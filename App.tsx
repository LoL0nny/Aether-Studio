
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { 
  Play, 
  Square, 
  Settings2, 
  Music2, 
  Volume2, 
  Disc, 
  Library, 
  Home, 
  Sparkles, 
  Zap, 
  Mic2,
  AlertCircle,
  Mic,
  Lightbulb,
  Search,
  Video,
  Upload,
  ExternalLink,
  Loader2,
  Link2,
  VolumeX,
  Volume1
} from 'lucide-react';
import { 
  generateSongStructure, 
  synthesizeStemAudio, 
  decodeAudioData, 
  transcribeAudio, 
  getQuickSuggestions,
  searchMusicTrends,
  generateMusicVideo,
  generateInstrumentSample
} from './services/geminiService';
import { SongStructure, AudioTrack, StemType, GenerationParams, SearchResult } from './types';
import { STEM_CONFIG } from './constants';
import Waveform from './components/Waveform';
import MixerTrack from './components/MixerTrack';

const App: React.FC = () => {
  const [params, setParams] = useState<GenerationParams>({
    lyrics: '',
    style: '',
    key: 'C',
    scale: 'Major',
    vocalGender: 'Female',
    vocalStyle: 'Powerful',
    instruments: ['Drums', 'Bass', 'Vocals', 'Synths', 'Pads']
  });
  
  const [isGenerating, setIsGenerating] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isGeneratingVideo, setIsGeneratingVideo] = useState(false);
  const [previewingStem, setPreviewingStem] = useState<StemType | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResult | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [generationStep, setGenerationStep] = useState<string>('');
  const [activeSong, setActiveSong] = useState<SongStructure | null>(null);
  const [library, setLibrary] = useState<SongStructure[]>([]);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarView, setSidebarView] = useState<'create' | 'library' | 'visuals'>('create');
  const [masterGainValue, setMasterGainValue] = useState(0.8);
  
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const sourceNodesRef = useRef<Map<string, AudioBufferSourceNode>>(new Map());
  const gainNodesRef = useRef<Map<string, GainNode>>(new Map());
  const panNodesRef = useRef<Map<string, PannerNode>>(new Map());
  const analysersRef = useRef<Map<string, AnalyserNode>>(new Map());
  const eqNodesRef = useRef<Map<string, { low: BiquadFilterNode, mid: BiquadFilterNode, high: BiquadFilterNode }>>(new Map());
  const masterCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const masterGainNodeRef = useRef<GainNode | null>(null);
  
  const sidechainAnimFrameRef = useRef<number | null>(null);

  const initAudio = async () => {
    if (!audioCtxRef.current) {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioCtxRef.current = ctx;

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(masterGainValue, ctx.currentTime);
      masterGainNodeRef.current = masterGain;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-24, ctx.currentTime);
      compressor.knee.setValueAtTime(30, ctx.currentTime);
      compressor.ratio.setValueAtTime(12, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.25, ctx.currentTime);
      masterCompressorRef.current = compressor;
      
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);
    }
    
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
  };

  useEffect(() => {
    if (masterGainNodeRef.current && audioCtxRef.current) {
      masterGainNodeRef.current.gain.setTargetAtTime(masterGainValue, audioCtxRef.current.currentTime, 0.05);
    }
  }, [masterGainValue]);

  useEffect(() => {
    const processSidechain = () => {
      tracks.forEach(track => {
        if (track.sidechainSourceId) {
          const triggerAnalyser = analysersRef.current.get(track.sidechainSourceId);
          const targetGain = gainNodesRef.current.get(track.id);
          
          if (triggerAnalyser && targetGain) {
            const bufferLength = triggerAnalyser.frequencyBinCount;
            const dataArray = new Uint8Array(bufferLength);
            triggerAnalyser.getByteTimeDomainData(dataArray);
            
            let sumSquares = 0;
            for (let i = 0; i < bufferLength; i++) {
              const dev = (dataArray[i] - 128) / 128;
              sumSquares += dev * dev;
            }
            const rms = Math.sqrt(sumSquares / bufferLength);
            
            const duckingAmount = 0.8;
            const envValue = 1 - (rms * duckingAmount * 3);
            const clampedEnv = Math.max(0.2, Math.min(1, envValue));
            
            const baseVol = track.volume;
            targetGain.gain.setTargetAtTime(baseVol * clampedEnv, audioCtxRef.current!.currentTime, 0.05);
          }
        }
      });
      sidechainAnimFrameRef.current = requestAnimationFrame(processSidechain);
    };

    if (isPlaying) {
      sidechainAnimFrameRef.current = requestAnimationFrame(processSidechain);
    } else {
      if (sidechainAnimFrameRef.current) cancelAnimationFrame(sidechainAnimFrameRef.current);
    }

    return () => {
      if (sidechainAnimFrameRef.current) cancelAnimationFrame(sidechainAnimFrameRef.current);
    };
  }, [isPlaying, tracks]);

  const handlePreviewInstrument = async (type: StemType) => {
    if (previewingStem) return;
    await initAudio();
    setPreviewingStem(type);
    try {
      const audioBytes = await generateInstrumentSample(type, params.style);
      const buffer = await decodeAudioData(audioBytes, audioCtxRef.current!);
      const source = audioCtxRef.current!.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtxRef.current!.destination);
      source.start();
    } catch (e) {
      console.error(e);
      setError("Failed to generate instrument sample.");
    } finally {
      setPreviewingStem(null);
    }
  };

  const handleTranscribe = async () => {
    try {
      setIsTranscribing(true);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      const chunks: Blob[] = [];

      mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
      mediaRecorder.onstop = async () => {
        const blob = new Blob(chunks, { type: 'audio/wav' });
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        reader.onloadend = async () => {
          const base64 = (reader.result as string).split(',')[1];
          const text = await transcribeAudio(base64);
          setParams(prev => ({ ...prev, lyrics: prev.lyrics + " " + text }));
          setIsTranscribing(false);
          stream.getTracks().forEach(t => t.stop());
        };
      };

      mediaRecorder.start();
      setTimeout(() => mediaRecorder.stop(), 5000);
    } catch (err) {
      console.error(err);
      setIsTranscribing(false);
      setError("Microphone access denied.");
    }
  };

  const handleSearchTrends = async () => {
    if (!params.style && !params.lyrics) return;
    setIsSearching(true);
    setSearchResults(null);
    try {
      const res = await searchMusicTrends(params.style || params.lyrics);
      setSearchResults(res);
    } catch (e) {
      console.error(e);
      setError("Search failed. Try again later.");
    } finally {
      setIsSearching(false);
    }
  };

  const handleQuickSuggest = async () => {
    if (!params.lyrics) return;
    setIsSuggesting(true);
    try {
      const styles = await getQuickSuggestions(params.lyrics);
      setSuggestions(styles);
    } catch (e) {
      console.error(e);
    } finally {
      setIsSuggesting(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => setUploadedImage(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const handleGenerateVideo = async () => {
    if (!uploadedImage || !activeSong) return;
    
    if (!(window as any).aistudio?.hasSelectedApiKey()) {
      await (window as any).aistudio?.openSelectKey();
      return;
    }

    setIsGeneratingVideo(true);
    try {
      const base64 = uploadedImage.split(',')[1];
      const url = await generateMusicVideo({
        imageBytes: base64,
        prompt: `Cinematic music video visuals for a ${activeSong.genre} track titled ${activeSong.title}. Ethereal, moody atmosphere.`,
        ratio: '16:9'
      });
      setVideoUrl(url);
    } catch (err: any) {
      console.error(err);
      if (err.message?.includes("Requested entity was not found")) {
        await (window as any).aistudio?.openSelectKey();
      }
      setError("Video generation failed.");
    } finally {
      setIsGeneratingVideo(false);
    }
  };

  const stopAll = useCallback(() => {
    setIsPlaying(false);
    sourceNodesRef.current.forEach(node => {
      try { node.stop(); } catch(e) {}
    });
    sourceNodesRef.current.clear();
  }, []);

  const playAll = useCallback(async (currentTracks: AudioTrack[]) => {
    await initAudio();
    if (!audioCtxRef.current || currentTracks.length === 0) return;

    stopAll();
    const ctx = audioCtxRef.current!;
    const globalStartTime = ctx.currentTime + 0.1;
    setIsPlaying(true);
    
    const anySolo = currentTracks.some(t => t.isSolo);

    currentTracks.forEach(track => {
      if (track.buffer && masterCompressorRef.current) {
        const source = ctx.createBufferSource();
        source.buffer = track.buffer;
        
        let analyser = analysersRef.current.get(track.id);
        if (!analyser) {
          analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analysersRef.current.set(track.id, analyser);
        }

        let eq = eqNodesRef.current.get(track.id);
        if (!eq) {
          const low = ctx.createBiquadFilter();
          low.type = 'lowshelf';
          low.frequency.value = 100;
          const mid = ctx.createBiquadFilter();
          mid.type = 'peaking';
          mid.frequency.value = 1000;
          mid.Q.value = 1;
          const high = ctx.createBiquadFilter();
          high.type = 'highshelf';
          high.frequency.value = 10000;
          eq = { low, mid, high };
          eqNodesRef.current.set(track.id, eq);
        }
        
        eq.low.gain.setValueAtTime(track.eq.low, ctx.currentTime);
        eq.mid.gain.setValueAtTime(track.eq.mid, ctx.currentTime);
        eq.high.gain.setValueAtTime(track.eq.high, ctx.currentTime);

        let gainNode = gainNodesRef.current.get(track.id);
        if (!gainNode) {
          gainNode = ctx.createGain();
          gainNodesRef.current.set(track.id, gainNode);
        }
        
        const targetGain = track.isMuted ? 0 : (anySolo && !track.isSolo ? 0 : track.volume);
        gainNode.gain.setValueAtTime(targetGain, ctx.currentTime);

        let panNode = panNodesRef.current.get(track.id);
        if (!panNode) {
          panNode = ctx.createPanner();
          panNode.panningModel = 'equalpower';
          panNodesRef.current.set(track.id, panNode);
        }
        panNode.positionX.setValueAtTime(track.pan, ctx.currentTime);

        source.connect(eq.low);
        eq.low.connect(eq.mid);
        eq.mid.connect(eq.high);
        eq.high.connect(analyser);
        analyser.connect(panNode);
        panNode.connect(gainNode);
        gainNode.connect(masterCompressorRef.current);
        
        source.loop = true;
        source.start(globalStartTime);
        sourceNodesRef.current.set(track.id, source);
      }
    });
  }, [stopAll]);

  const handleUpdateTrack = (id: string, updates: Partial<AudioTrack>) => {
    setTracks(prev => {
      const nextTracks = prev.map(t => t.id === id ? { ...t, ...updates } : t);
      const anySolo = nextTracks.some(t => t.isSolo);
      const track = nextTracks.find(t => t.id === id);
      
      if (track) {
        const ctx = audioCtxRef.current;
        const now = ctx?.currentTime || 0;
        const gain = gainNodesRef.current.get(track.id);
        if (gain) {
          const targetGain = track.isMuted ? 0 : (anySolo && !track.isSolo ? 0 : track.volume);
          gain.gain.setTargetAtTime(targetGain, now, 0.05);
        }
        const pan = panNodesRef.current.get(track.id);
        if (pan) pan.positionX.setTargetAtTime(track.pan, now, 0.08);
        if (updates.eq) {
          const eqNodes = eqNodesRef.current.get(track.id);
          if (eqNodes) {
            eqNodes.low.gain.setTargetAtTime(track.eq.low, now, 0.1);
            eqNodes.mid.gain.setTargetAtTime(track.eq.mid, now, 0.1);
            eqNodes.high.gain.setTargetAtTime(track.eq.high, now, 0.1);
          }
        }
      }
      return nextTracks;
    });
  };

  const handleGenerate = async () => {
    if (!params.style || !params.lyrics) {
      setError("Please provide lyrics and a style.");
      return;
    }
    await initAudio();
    setIsGenerating(true);
    setError(null);
    stopAll();

    try {
      setGenerationStep('Architecting Arrangement...');
      const structure = await generateSongStructure(params);
      
      setGenerationStep(`Rendering 5 Stems in Parallel...`);
      
      // Generate all stems in parallel for better performance
      const stemPromises = structure.stems.map(async (stem, index) => {
        try {
          const instruction = stem.type === StemType.VOCALS 
            ? structure.lyrics.chorus 
            : stem.performance_instruction;

          const audioBytes = await synthesizeStemAudio(instruction, stem.type as StemType, {
            genre: structure.genre,
            bpm: structure.bpm,
            key: structure.key,
            vocalStyle: params.vocalStyle
          });

          const buffer = await decodeAudioData(audioBytes, audioCtxRef.current!);
          
          let defaultPan = 0;
          if (stem.type === StemType.SYNTH) defaultPan = -0.5;
          if (stem.type === StemType.PADS) defaultPan = 0.5;

          return {
            id: `stem-${index}-${Date.now()}`,
            name: stem.type,
            type: stem.type as StemType,
            description: stem.description,
            buffer: buffer,
            volume: stem.type === StemType.VOCALS ? 0.9 : 0.6,
            pan: defaultPan,
            isMuted: false,
            isSolo: false,
            color: STEM_CONFIG[stem.type as StemType].color,
            eq: { low: 0, mid: 0, high: 0 }
          } as AudioTrack;
        } catch (stemError) {
          console.warn(`Failed to synthesize stem: ${stem.type}`, stemError);
          return null;
        }
      });

      const results = await Promise.all(stemPromises);
      const tracksToBuild = results.filter((t): t is AudioTrack => t !== null);

      if (tracksToBuild.length === 0) {
        throw new Error("Failed to generate any audio stems.");
      }

      setTracks(tracksToBuild);
      setActiveSong(structure);
      setLibrary(prev => [structure, ...prev]);
      playAll(tracksToBuild);
      
    } catch (err: any) {
      console.error(err);
      setError(err.message || "An error occurred during generation.");
    } finally {
      setIsGenerating(false);
      setGenerationStep('');
    }
  };

  const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  return (
    <div className="flex h-screen bg-[#020202] text-zinc-100 font-sans selection:bg-pink-500/30">
      <nav className="w-16 border-r border-zinc-900 flex flex-col items-center py-6 gap-8 bg-zinc-950/50 backdrop-blur-md">
        <div className="w-10 h-10 bg-gradient-to-tr from-pink-600 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-pink-600/20">
          <Disc className="text-white animate-spin-slow" size={20} />
        </div>
        <div className="flex flex-col gap-6">
          <button onClick={() => setSidebarView('create')} className={`p-2.5 rounded-xl transition-all ${sidebarView === 'create' ? 'bg-zinc-800 text-white shadow-inner' : 'text-zinc-600 hover:text-zinc-300'}`}>
            <Home size={22} />
          </button>
          <button onClick={() => setSidebarView('library')} className={`p-2.5 rounded-xl transition-all ${sidebarView === 'library' ? 'bg-zinc-800 text-white shadow-inner' : 'text-zinc-600 hover:text-zinc-300'}`}>
            <Library size={22} />
          </button>
          <button onClick={() => setSidebarView('visuals')} className={`p-2.5 rounded-xl transition-all ${sidebarView === 'visuals' ? 'bg-zinc-800 text-white shadow-inner' : 'text-zinc-600 hover:text-zinc-300'}`}>
            <Video size={22} />
          </button>
        </div>
      </nav>

      <aside className="w-[400px] border-r border-zinc-900 bg-[#050505] flex flex-col overflow-y-auto custom-scrollbar shadow-2xl">
        {sidebarView === 'create' && (
          <div className="p-7 space-y-8">
            <header className="flex justify-between items-start">
              <div>
                <h2 className="text-2xl font-black tracking-tight mb-1 uppercase italic">Aether Studio</h2>
                <p className="text-zinc-500 text-[10px] font-black uppercase tracking-[0.2em]">Nuanced AI Orchestration</p>
              </div>
              <div className="flex gap-2">
                <button 
                  onClick={handleQuickSuggest} 
                  disabled={isSuggesting || !params.lyrics}
                  className="p-2 bg-indigo-600/20 text-indigo-400 rounded-xl hover:bg-indigo-600/30 transition-all disabled:opacity-30"
                  title="Smart Suggestions"
                >
                  <Lightbulb size={20} className={isSuggesting ? "animate-pulse" : ""} />
                </button>
                <button 
                  onClick={handleSearchTrends} 
                  disabled={isSearching || (!params.style && !params.lyrics)}
                  className="p-2 bg-emerald-600/20 text-emerald-400 rounded-xl hover:bg-emerald-600/30 transition-all disabled:opacity-30"
                  title="Search Music Trends"
                >
                  <Search size={20} className={isSearching ? "animate-spin" : ""} />
                </button>
              </div>
            </header>

            <div className="space-y-6">
              <div className="space-y-2.5 relative">
                <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Lyrics & Mood</label>
                <textarea 
                  value={params.lyrics}
                  onChange={(e) => setParams({...params, lyrics: e.target.value})}
                  placeholder="Type or speak your ideas..."
                  className="w-full h-28 bg-zinc-900/30 border border-zinc-800/80 rounded-2xl p-4 text-sm focus:ring-2 focus:ring-pink-500/30 outline-none resize-none"
                />
                <button 
                  onClick={handleTranscribe}
                  className={`absolute bottom-3 right-3 p-2 rounded-full transition-all ${isTranscribing ? 'bg-red-600 text-white animate-pulse' : 'bg-zinc-800 text-zinc-400 hover:text-white'}`}
                >
                  <Mic size={16} />
                </button>
              </div>

              {searchResults && (
                <div className="p-4 bg-zinc-900/40 border border-emerald-500/20 rounded-2xl animate-in zoom-in-95">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-emerald-400 mb-2 flex items-center gap-2">
                    <Search size={12} /> Trend Intelligence
                  </h4>
                  <p className="text-[11px] text-zinc-300 leading-relaxed mb-3 italic">"{searchResults.text}"</p>
                  <div className="flex flex-col gap-1.5">
                    {searchResults.sources.slice(0, 2).map((s, i) => (
                      <a key={i} href={s.uri} target="_blank" className="flex items-center gap-2 text-[8px] font-black text-zinc-500 hover:text-white uppercase tracking-widest group">
                        <ExternalLink size={10} className="group-hover:text-emerald-500" /> {s.title}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {suggestions.length > 0 && (
                <div className="flex flex-wrap gap-2 animate-in fade-in slide-in-from-top-2">
                  {suggestions.map(s => (
                    <button 
                      key={s} 
                      onClick={() => setParams({...params, style: s})}
                      className="px-3 py-1 bg-indigo-500/10 border border-indigo-500/30 rounded-full text-[9px] font-black uppercase tracking-widest text-indigo-300 hover:bg-indigo-500/20 transition-all"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2.5">
                <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Musical Genre</label>
                <input 
                  value={params.style}
                  onChange={(e) => setParams({...params, style: e.target.value})}
                  placeholder="e.g. Dreamy Lo-fi, Cinematic Orchestral"
                  className="w-full bg-zinc-900/30 border border-zinc-800/80 rounded-2xl p-4 text-sm focus:ring-2 focus:ring-pink-500/30 outline-none"
                />
              </div>

              {/* Sonic Palette Previews */}
              <div className="space-y-2.5">
                <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Sonic Palette Palette</label>
                <div className="grid grid-cols-3 gap-2">
                  {Object.values(StemType).map(type => (
                    <button 
                      key={type}
                      onClick={() => handlePreviewInstrument(type as StemType)}
                      disabled={!!previewingStem}
                      className={`group relative flex items-center gap-2 p-2 rounded-xl border border-zinc-800/80 bg-zinc-900/20 hover:border-zinc-700 transition-all ${previewingStem === type ? 'ring-1 ring-pink-500' : ''}`}
                    >
                      <div className="w-6 h-6 rounded-lg flex items-center justify-center bg-zinc-800 group-hover:bg-zinc-700 transition-colors">
                        {previewingStem === type ? <Loader2 size={12} className="animate-spin text-pink-500" /> : <Volume1 size={12} className="text-zinc-500 group-hover:text-white" />}
                      </div>
                      <span className="text-[8px] font-black uppercase tracking-widest text-zinc-500 group-hover:text-zinc-300">{type}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Musical Key</label>
                <div className="grid grid-cols-6 gap-1">
                  {KEYS.map(k => (
                    <button 
                      key={k}
                      onClick={() => setParams({...params, key: k})}
                      className={`py-2 rounded-lg text-[10px] font-black transition-all border ${params.key === k ? 'bg-pink-600 border-pink-500 text-white shadow-lg shadow-pink-500/20' : 'bg-zinc-900/40 border-zinc-800 text-zinc-500 hover:border-zinc-700'}`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  {['Major', 'Minor'].map(s => (
                    <button 
                      key={s}
                      onClick={() => setParams({...params, scale: s as any})}
                      className={`py-2 rounded-xl text-[9px] font-black uppercase tracking-[0.2em] transition-all border ${params.scale === s ? 'bg-zinc-200 text-zinc-900' : 'bg-zinc-900/40 border-zinc-800 text-zinc-500'}`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <button 
                onClick={handleGenerate}
                disabled={isGenerating}
                className="group relative w-full bg-white text-black py-5 rounded-2xl font-black uppercase tracking-[0.2em] text-xs hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-3 mt-4 disabled:opacity-40"
              >
                <Zap size={18} className="text-indigo-600" />
                {isGenerating ? 'Synthesizing...' : 'Generate New Band'}
              </button>
              
              {error && (
                <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center gap-3 text-red-400 text-[11px] font-bold animate-in fade-in zoom-in-95">
                  <AlertCircle size={16} />
                  {error}
                </div>
              )}
            </div>
          </div>
        )}

        {sidebarView === 'visuals' && (
          <div className="p-7 space-y-8 animate-in slide-in-from-right-4">
             <header>
                <h2 className="text-2xl font-black tracking-tight mb-1 uppercase italic">Visualizer</h2>
                <p className="text-zinc-500 text-[10px] font-black uppercase tracking-[0.2em]">Veo 3.1 Fast Video Synth</p>
             </header>

             <div className="space-y-6">
                <div className="space-y-4">
                   <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Reference Image</label>
                   <div className="aspect-video bg-zinc-900 rounded-3xl border-2 border-dashed border-zinc-800 flex flex-col items-center justify-center overflow-hidden relative group">
                      {uploadedImage ? (
                        <>
                          <img src={uploadedImage} className="w-full h-full object-cover opacity-60 group-hover:opacity-100 transition-opacity" alt="Preview" />
                          <button onClick={() => setUploadedImage(null)} className="absolute top-4 right-4 bg-black/60 p-2 rounded-full text-white">
                            <Square size={16} fill="currentColor" />
                          </button>
                        </>
                      ) : (
                        <>
                          <Upload className="text-zinc-700 mb-2" size={32} />
                          <p className="text-[9px] font-black text-zinc-600 uppercase">Click to upload</p>
                          <input type="file" accept="image/*" onChange={handleImageUpload} className="absolute inset-0 opacity-0 cursor-pointer" />
                        </>
                      )}
                   </div>
                </div>

                <button 
                  onClick={handleGenerateVideo}
                  disabled={isGeneratingVideo || !uploadedImage || !activeSong}
                  className="w-full bg-indigo-600 text-white py-5 rounded-2xl font-black uppercase tracking-[0.2em] text-xs hover:bg-indigo-500 disabled:opacity-40 transition-all flex items-center justify-center gap-3"
                >
                  {isGeneratingVideo ? <Loader2 className="animate-spin" size={18} /> : <Video size={18} />}
                  {isGeneratingVideo ? 'Synthesizing Video...' : 'Animate with Veo'}
                </button>

                {videoUrl && (
                  <div className="space-y-4 animate-in zoom-in-95 pt-4 border-t border-zinc-900">
                     <label className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600 ml-1">Generated Output</label>
                     <video src={videoUrl} controls className="w-full rounded-2xl shadow-2xl border border-zinc-800" />
                  </div>
                )}
             </div>
          </div>
        )}

        {sidebarView === 'library' && (
          <div className="p-7 space-y-6">
            <h2 className="text-2xl font-black tracking-tight uppercase italic">Session Library</h2>
            {library.length === 0 ? (
              <p className="text-zinc-600 text-[10px] font-black uppercase text-center py-10 tracking-[0.3em]">No saved sessions</p>
            ) : library.map(song => (
              <button 
                key={song.id}
                onClick={() => setActiveSong(song)}
                className={`w-full text-left p-4 rounded-2xl border transition-all flex items-center gap-4 group ${activeSong?.id === song.id ? 'bg-zinc-800/80 border-zinc-700' : 'bg-zinc-900/20 border-zinc-900 hover:border-zinc-800'}`}
              >
                <div className="w-10 h-10 bg-zinc-900 rounded-xl flex items-center justify-center group-hover:bg-zinc-800 border border-zinc-800">
                  <Music2 size={16} className="text-pink-500" />
                </div>
                <div className="flex-1 overflow-hidden">
                  <h4 className="font-black truncate text-sm tracking-tight">{song.title}</h4>
                  <div className="text-[9px] text-zinc-600 font-black uppercase tracking-widest italic">{song.genre} • {song.key}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </aside>

      <main className="flex-1 flex flex-col bg-[#020202]">
        {activeSong ? (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="h-20 border-b border-zinc-900 flex items-center px-10 justify-between bg-zinc-950/40 backdrop-blur-2xl">
              <div className="flex items-center gap-8">
                <button 
                  onClick={isPlaying ? stopAll : () => playAll(tracks)}
                  className={`flex items-center gap-4 px-10 py-3.5 rounded-full font-black text-xs uppercase tracking-[0.3em] transition-all active:scale-95 shadow-2xl ${isPlaying ? 'bg-white text-black' : 'bg-indigo-600 text-white shadow-indigo-600/30 hover:bg-indigo-500'}`}
                >
                  {isPlaying ? <Square size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
                  {isPlaying ? 'Stop Session' : 'Start Playback'}
                </button>
                
                <div className="flex items-center gap-8 bg-zinc-900/30 px-8 py-3 rounded-2xl border border-zinc-800/50 shadow-inner">
                   <div className="flex flex-col">
                     <span className="text-[8px] font-black uppercase text-zinc-600 tracking-widest mb-1 text-center">Tempo</span>
                     <span className="text-pink-500 font-black mono text-sm leading-none">{activeSong.bpm}</span>
                   </div>
                   <div className="w-px h-6 bg-zinc-800" />
                   <div className="flex flex-col">
                     <span className="text-[8px] font-black uppercase text-zinc-600 tracking-widest mb-1 text-center">Scale</span>
                     <span className="text-white font-black text-sm leading-none">{activeSong.key}</span>
                   </div>
                   <div className="w-px h-6 bg-zinc-800" />
                   <div className="flex items-center gap-3">
                      <Sparkles size={16} className="text-emerald-500" />
                      <span className="text-[10px] font-black uppercase text-zinc-500 tracking-widest">Master Saturation Live</span>
                   </div>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-10 custom-scrollbar bg-[radial-gradient(circle_at_top,_#0a0a1a,_transparent)]">
              <div className="mb-12">
                <h1 className="text-7xl font-black tracking-tighter mb-4 italic bg-clip-text text-transparent bg-gradient-to-r from-white via-zinc-400 to-zinc-700">{activeSong.title}</h1>
                <p className="text-zinc-600 font-black uppercase tracking-[0.8em] text-[10px] ml-1">High-Fidelity Multi-Track Logic • Pro Dynamic Simulation</p>
              </div>

              <div className="grid grid-cols-1 gap-6">
                {tracks.map(track => (
                  <div key={track.id} className="flex gap-8 items-center bg-zinc-950/40 p-3 pr-10 rounded-[2.5rem] border border-zinc-900/80 hover:border-zinc-700 transition-all group relative overflow-hidden">
                    <div className="w-56 p-5 flex flex-col gap-4 z-10 border-r border-zinc-900/50">
                      <div className="flex items-center gap-4">
                        <div className="w-4 h-4 rounded-full shadow-[0_0_15px_currentColor]" style={{ color: track.color, backgroundColor: 'currentColor' }} />
                        <span className="font-black uppercase tracking-[0.2em] text-[11px] text-zinc-300 truncate">{track.name}</span>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => handleUpdateTrack(track.id, { isMuted: !track.isMuted })} className={`text-[10px] font-black px-4 py-2 rounded-xl border transition-all ${track.isMuted ? 'bg-red-600 border-red-500 text-white' : 'bg-zinc-900/60 border-zinc-800 text-zinc-500 hover:text-zinc-300'}`}>MUTE</button>
                        <button onClick={() => handleUpdateTrack(track.id, { isSolo: !track.isSolo })} className={`text-[10px] font-black px-4 py-2 rounded-xl border transition-all ${track.isSolo ? 'bg-yellow-500 border-yellow-400 text-zinc-950' : 'bg-zinc-900/60 border-zinc-800 text-zinc-500 hover:text-zinc-300'}`}>SOLO</button>
                      </div>
                    </div>

                    <div className="flex-1 h-24 bg-black/60 rounded-[2rem] border border-zinc-900/50 overflow-hidden relative shadow-inner">
                       <Waveform color={track.color} intensity={track.buffer ? 1 : 0.1} isPlaying={isPlaying && !track.isMuted} height={96} />
                       <div className="absolute top-2 right-6 text-[8px] font-black text-zinc-800 tracking-[0.4em] uppercase flex items-center gap-2">
                          PCM STREAM RAW_2.5
                          {track.sidechainSourceId && <span className="text-indigo-400 flex items-center gap-1"><Link2 size={8}/> DUCKING</span>}
                       </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="h-96 border-t border-zinc-900 bg-[#050505]/95 backdrop-blur-3xl p-10 flex gap-8 overflow-x-auto custom-scrollbar items-end shadow-2xl relative">
               <div className="absolute top-4 left-1/2 -translate-x-1/2 text-[10px] font-black text-zinc-800 tracking-[1em] uppercase pointer-events-none">Virtual Mixing Console v2.5</div>
               {tracks.map(track => (
                 <MixerTrack key={track.id} track={track} allTracks={tracks} onUpdate={handleUpdateTrack} isPlaying={isPlaying} />
               ))}
               <div className="flex flex-col items-center bg-zinc-900/40 rounded-[2rem] p-8 w-40 border-2 border-zinc-800/50 ml-auto h-full justify-between shadow-2xl relative">
                <Volume2 size={24} className="text-zinc-600 mt-4" />
                <div className="flex-1 w-full flex justify-center py-8 relative">
                   <div className="w-1.5 bg-zinc-800 h-full absolute rounded-full shadow-inner" />
                   <div className="absolute bottom-10 w-2.5 bg-gradient-to-t from-pink-600 via-indigo-600 to-indigo-400 h-2/3 rounded-full blur-[3px] opacity-40 shadow-[0_0_30px_#4f46e5]" />
                   <input 
                    type="range" 
                    min="0"
                    max="1.5"
                    step="0.01"
                    value={masterGainValue}
                    onChange={(e) => setMasterGainValue(parseFloat(e.target.value))}
                    className="appearance-none bg-transparent w-48 -rotate-90 absolute top-1/2 cursor-pointer fader-range" 
                   />
                </div>
                <span className="text-[11px] font-black text-zinc-300 uppercase italic tracking-widest">MASTER OUT</span>
               </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-16 text-center">
            <div className="relative mb-12">
               <div className="absolute inset-0 bg-pink-500 blur-[100px] opacity-10 animate-pulse" />
               <Disc className="text-zinc-900 animate-spin-slow relative" size={180} />
               <Zap className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-pink-600" size={56} />
            </div>
            <h2 className="text-6xl font-black tracking-tighter mb-6 uppercase italic text-transparent bg-clip-text bg-gradient-to-b from-white to-zinc-800">Aether Engine V2</h2>
            <p className="text-zinc-600 max-w-md mx-auto mb-12 text-sm font-black uppercase tracking-[0.4em] leading-relaxed">
              Multi-Stem Synthesis • Pro Dynamic Phrasing • Veo Visual Integration
            </p>
            <button onClick={() => setSidebarView('create')} className="bg-white text-black px-16 py-6 rounded-[2rem] font-black text-xs uppercase tracking-[0.4em] flex items-center gap-5 hover:scale-105 transition-all shadow-2xl group active:scale-95">
              <Zap size={24} className="group-hover:rotate-12 transition-transform text-indigo-600" /> Start Band Session
            </button>
          </div>
        )}
      </main>

      {isGenerating && (
        <div className="fixed inset-0 bg-black/99 backdrop-blur-3xl z-[100] flex flex-col items-center justify-center">
           <Disc className="text-pink-600 animate-spin-slow mb-12 shadow-[0_0_120px_#db277720]" size={120} />
           <div className="flex flex-col items-center gap-4">
             <h2 className="text-4xl font-black tracking-tighter uppercase italic text-transparent bg-clip-text bg-gradient-to-r from-white via-pink-500 to-indigo-600 animate-pulse">
               {generationStep}
             </h2>
             <div className="h-1.5 w-80 bg-zinc-900 rounded-full mt-6 overflow-hidden border border-zinc-800">
                <div className="h-full bg-pink-600 animate-shimmer w-1/3 shadow-[0_0_15px_#db2777]" />
             </div>
             <p className="mt-4 text-zinc-700 font-black uppercase tracking-[0.8em] text-[10px]">Processing Multi-Stem Nuance Data</p>
           </div>
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 5px; height: 5px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #222; border-radius: 10px; }
        @keyframes spin-slow { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .animate-spin-slow { animation: spin-slow 15s linear infinite; }
        @keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
        .animate-shimmer { animation: shimmer 1.5s infinite ease-in-out; }
        .fader-range { -webkit-appearance: none; }
        .fader-range::-webkit-slider-thumb { 
          -webkit-appearance: none; 
          width: 24px; height: 36px; 
          background: #eee; 
          border-radius: 4px; 
          cursor: pointer; 
          border: 1px solid #999;
          box-shadow: 0 4px 10px rgba(0,0,0,0.5);
        }
      `}</style>
    </div>
  );
};

export default App;
