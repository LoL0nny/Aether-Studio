export enum StemType {
  VOCALS = 'VOCALS',
  DRUMS = 'DRUMS',
  BASS = 'BASS',
  SYNTH = 'SYNTH',
  PADS = 'PADS',
  GUITAR = 'GUITAR',
  PIANO = 'PIANO'
}

export interface SongStructure {
  id: string;
  title: string;
  bpm: number;
  key: string;
  genre: string;
  lyrics: {
    verse: string;
    chorus: string;
    bridge: string;
  };
  stems: Array<{
    type: StemType;
    description: string;
    performance_instruction: string;
    intensity: number;
  }>;
  vocalGender: 'Male' | 'Female' | 'Non-binary';
  createdAt: number;
}

export interface AudioTrack {
  id: string;
  name: string;
  type: StemType;
  description?: string; // Detailed sonic description from the AI
  buffer?: AudioBuffer;
  volume: number;
  pan: number; // -1 to 1
  isMuted: boolean;
  isSolo: boolean;
  color: string;
  eq: {
    low: number;   // -12 to 12 dB
    mid: number;   // -12 to 12 dB
    high: number;  // -12 to 12 dB
  };
  sidechainSourceId?: string; // ID of the track that triggers ducking
}

export interface GenerationParams {
  lyrics: string;
  style: string;
  key: string;
  scale: 'Major' | 'Minor';
  vocalGender: string;
  vocalStyle: string;
  instruments: string[];
}

export interface SearchResult {
  text: string;
  sources: { title: string; uri: string }[];
}