
import React, { useMemo } from 'react';

interface WaveformProps {
  intensity: number;
  color: string;
  isPlaying: boolean;
  height?: number;
}

const Waveform: React.FC<WaveformProps> = ({ intensity, color, isPlaying, height = 40 }) => {
  const bars = useMemo(() => {
    return Array.from({ length: 60 }).map(() => ({
      baseHeight: Math.random() * intensity * height + 2,
      variance: Math.random() * 5 + 2
    }));
  }, [intensity, height]);

  return (
    <div className="flex items-center gap-[2px] h-full w-full overflow-hidden">
      {bars.map((bar, i) => (
        <div
          key={i}
          className="w-[3px] rounded-full transition-all duration-300"
          style={{
            backgroundColor: color,
            height: isPlaying 
              ? `${bar.baseHeight + (Math.sin(Date.now() / 100 + i) * bar.variance)}px` 
              : `${bar.baseHeight}px`,
            opacity: 0.6 + (intensity * 0.4)
          }}
        />
      ))}
    </div>
  );
};

export default Waveform;
