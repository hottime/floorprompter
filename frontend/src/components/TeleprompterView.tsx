import React, { useState, useEffect, useRef } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

interface ScriptSegment {
  id: number;
  text: string;
}

interface Props {
  segments: ScriptSegment[];
  activeId: number;
}

export const TeleprompterView: React.FC<Props> = ({ segments, activeId }) => {
  const [fontSize, setFontSize] = useState<number>(36); // 기본 36px
  const activeRef = useRef<HTMLSpanElement | null>(null);

  // 현재 읽는 문장이 바뀌면 화면 중앙으로 부드럽게 자동 스크롤
  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeId, fontSize]); // 폰트 크기 변경 시에도 현재 위치 재정렬

  const increaseFont = () => setFontSize((prev) => Math.min(prev + 4, 80));
  const decreaseFont = () => setFontSize((prev) => Math.max(prev - 4, 18));
  const resetFont = () => setFontSize(36);

  return (
    <div className="flex flex-col h-screen bg-neutral-950 text-neutral-100">
      {/* 상단 컨트롤 바 */}
      <div className="flex items-center justify-between px-6 py-3 bg-neutral-900 border-b border-neutral-800 shrink-0">
        <span className="font-semibold text-neutral-300">프롬프터 뷰어</span>
        <div className="flex items-center gap-3">
          <button
            onClick={decreaseFont}
            className="p-2 rounded bg-neutral-800 hover:bg-neutral-700"
            title="글자 작게"
          >
            <ZoomOut size={20} />
          </button>
          <span className="w-14 text-center font-mono text-sm">{fontSize}px</span>
          <button
            onClick={increaseFont}
            className="p-2 rounded bg-neutral-800 hover:bg-neutral-700"
            title="글자 크게"
          >
            <ZoomIn size={20} />
          </button>
          <button
            onClick={resetFont}
            className="p-2 rounded bg-neutral-800 hover:bg-neutral-700"
            title="기본 크기"
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </div>

      {/* 대본 스크롤 영역: 폰트 확대 시에도 자동 줄바꿈 보장 */}
      <div className="flex-1 overflow-y-auto px-8 py-24 md:px-16">
        <div
          style={{
            fontSize: `${fontSize}px`,
            lineHeight: 1.65,
            wordBreak: 'keep-all',     // 한국어 단어 단위 자연스러운 줄바꿈
            overflowWrap: 'break-word', // 긴 영문/URL 강제 줄바꿈
          }}
          className="max-w-5xl mx-auto whitespace-pre-wrap transition-all duration-150"
        >
          {segments.map((seg) => {
            const isActive = seg.id === activeId;
            return (
              <span
                key={seg.id}
                ref={isActive ? activeRef : null}
                className={`inline rounded px-1.5 py-0.5 transition-colors duration-200 ${
                  isActive
                    ? 'bg-amber-400/25 text-amber-300 font-bold'
                    : seg.id < activeId
                    ? 'text-neutral-500' // 이미 읽은 구간 흐리게 처리
                    : 'text-neutral-100'
                }`}
              >
                {seg.text}{' '}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
};