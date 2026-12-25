import React from 'react';

interface DebugFooterProps {
  enabled: boolean;
  isRecording: boolean;
  lastHeard: string;
  debugSlice: string;
}

export const DebugFooter: React.FC<DebugFooterProps> = ({
  enabled,
  isRecording,
  lastHeard,
  debugSlice,
}) => {
  // 디버그 모드가 꺼져 있을 때는 하단 바를 완전히 숨겨 본문 영역을 최대화
  if (!enabled) return null;

  return (
    <footer className="fixed bottom-0 left-0 right-0 bg-neutral-900/95 border-t border-amber-500/40 py-2 px-4 sm:px-6 text-xs text-neutral-400 flex flex-col gap-1 z-40 shadow-2xl">
      <div className="flex items-center justify-between">
        <div className="truncate">
          {isRecording ? (
            <>
              인식: <span className="text-neutral-200">{lastHeard || '대기 중...'}</span>
            </>
          ) : (
            <span className="text-neutral-500">일시정지됨 (Space 키로 재개)</span>
          )}
        </div>
        <div className="shrink-0 text-neutral-500 hidden sm:block">
          Space: 일시정지 | ↑↓: 문장이동 | M: 거울모드
        </div>
      </div>

      <div className="font-mono text-[11px] text-amber-300 truncate select-text">
        FIFO 6단어 슬라이스: {debugSlice}
      </div>
    </footer>
  );
};
