import { useState, useCallback } from 'react';

export type SupportedLang = 'ko-KR' | 'en-US' | 'ja-JP' | 'zh-CN';

export interface ScriptSegment {
  id: number;
  text: string;
  breakAfter?: boolean;
  paragraphGap?: boolean;
}

// 대본 텍스트 분석 후 기본 언어 자동 감지
export function detectScriptLanguage(segments: { text: string }[]): SupportedLang {
  const sample = segments.slice(0, 15).map((s) => s.text).join(' ');
  const koCount = (sample.match(/[가-힣]/g) || []).length;
  const jaCount = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  const zhCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const enCount = (sample.match(/[a-zA-Z]/g) || []).length;

  if (jaCount > 2 && jaCount >= koCount) return 'ja-JP';
  if (zhCount > 4 && koCount === 0 && jaCount === 0) return 'zh-CN';
  if (enCount > koCount * 2) return 'en-US';
  return 'ko-KR';
}

// 한국어·일본어·중국어 음절/한자 정규화
const normalizeSyllable = (str: string) =>
  str.replace(/[^가-힣\u3040-\u30ff\u4e00-\u9fffa-zA-Z0-9]/g, '').toLowerCase();

const tokenizeEn = (str: string) =>
  str
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

function matchSyllableSegment(spokenTail: string, target: string) {
  const s = normalizeSyllable(spokenTail);
  const t = normalizeSyllable(target);
  if (s.length < 2 || t.length < 2) return { score: 0, progress: 0 };

  const directIdx = t.indexOf(s);
  if (directIdx !== -1) {
    return {
      score: 1.0,
      progress: Math.min(1, (directIdx + s.length) / t.length),
    };
  }

  const sBigrams: string[] = [];
  for (let i = 0; i < s.length - 1; i++) sBigrams.push(s.slice(i, i + 2));

  let matchCount = 0;
  let lastPos = 0;
  for (const bg of sBigrams) {
    const pos = t.indexOf(bg, Math.max(0, lastPos - 4));
    if (pos !== -1) {
      matchCount++;
      lastPos = pos + 2;
    }
  }

  return {
    score: matchCount / sBigrams.length,
    progress: Math.min(1, lastPos / t.length),
  };
}

function matchEnglishSegment(spokenText: string, target: string) {
  const sWords = tokenizeEn(spokenText).slice(-5);
  const tWords = tokenizeEn(target);
  if (sWords.length === 0 || tWords.length === 0) return { score: 0, progress: 0 };

  const tailPhrase = sWords.slice(-3).join(' ');
  const targetPhrase = tWords.join(' ');
  if (sWords.length >= 2 && targetPhrase.includes(tailPhrase)) {
    const charIdx = targetPhrase.indexOf(tailPhrase) + tailPhrase.length;
    return {
      score: 1.0,
      progress: Math.min(1, charIdx / targetPhrase.length),
    };
  }

  let matchCount = 0;
  let lastWordIdx = 0;
  for (const sw of sWords) {
    const foundIdx = tWords.indexOf(sw, lastWordIdx);
    if (foundIdx !== -1) {
      matchCount++;
      lastWordIdx = foundIdx + 1;
    }
  }

  return {
    score: matchCount / sWords.length,
    progress: Math.min(1, lastWordIdx / tWords.length),
  };
}

export function useScriptMatcher(segments: ScriptSegment[], lang: SupportedLang) {
  const [activeId, setActiveId] = useState<number>(0);
  const [subProgress, setSubProgress] = useState<number>(0);
  const [status, setStatus] = useState<'listening' | 'paused_offscript'>('listening');

  const isWordBased = lang === 'en-US';

  const matchSpokenText = useCallback(
    (
      fullTranscript: string,
      visibleStart?: number,
      visibleEnd?: number,
      isManualMode?: boolean,
      onRelocated?: () => void
    ) => {
      if (!segments.length || !fullTranscript.trim()) return;

      const matchFn = (target: string) =>
        isWordBased
          ? matchEnglishSegment(fullTranscript, target)
          : matchSyllableSegment(normalizeSyllable(fullTranscript).slice(-14), target);

      // 수동 스크롤 중일 때는 현재 화면 내 문장만 탐색
      if (isManualMode && visibleStart !== undefined && visibleEnd !== undefined) {
        let visId = -1;
        let visScore = 0;
        let visProgress = 0;

        for (let i = Math.max(0, visibleStart); i <= Math.min(segments.length - 1, visibleEnd); i++) {
          if (i === activeId) continue;
          const { score, progress } = matchFn(segments[i].text);
          if (score > visScore) {
            visScore = score;
            visId = i;
            visProgress = progress;
          }
        }

        const threshold = isWordBased ? 0.65 : 0.42;
        if (visId !== -1 && visScore >= threshold) {
          setActiveId(visId);
          setSubProgress(visProgress);
          setStatus('listening');
          onRelocated?.();
          return;
        }
        setStatus('paused_offscript');
        return;
      }

      // 1단계: 현재 커서 기준 바로 다음 3문장 정상 추적
      const localEnd = Math.min(activeId + 3, segments.length - 1);
      let bestId = activeId;
      let bestScore = 0;
      let bestProgress = 0;

      for (let i = activeId; i <= localEnd; i++) {
        const { score, progress } = matchFn(segments[i].text);
        if (score > bestScore) {
          bestScore = score;
          bestId = i;
          bestProgress = progress;
        }
      }

      const localThreshold = isWordBased ? 0.55 : 0.38;
      if (bestScore >= localThreshold) {
        setActiveId(bestId);
        setSubProgress((prev) =>
          bestId === activeId ? Math.max(prev, bestProgress) : bestProgress
        );
        setStatus('listening');
        return;
      }

      // 2단계: 엄격한 건너뛰기 (뒤쪽에서 100% 일치 + 중복 0개일 때만)
      if (isWordBased) {
        const sWords = tokenizeEn(fullTranscript);
        if (sWords.length >= 4) {
          const phrase = sWords.slice(-5).join(' ');
          const exactMatches: number[] = [];
          for (let i = activeId + 1; i < segments.length; i++) {
            if (tokenizeEn(segments[i].text).join(' ').includes(phrase)) {
              exactMatches.push(i);
            }
          }
          if (exactMatches.length === 1) {
            setActiveId(exactMatches[0]);
            setSubProgress(0.5);
            setStatus('listening');
            onRelocated?.();
            return;
          }
        }
      } else {
        const cleanFull = normalizeSyllable(fullTranscript);
        if (cleanFull.length >= 6) {
          const exactMatches: { id: number; progress: number }[] = [];
          for (let i = activeId + 1; i < segments.length; i++) {
            const targetNorm = normalizeSyllable(segments[i].text);
            if (!targetNorm) continue;
            const isExact =
              targetNorm === cleanFull ||
              cleanFull.endsWith(targetNorm) ||
              (cleanFull.length >= 10 && targetNorm.includes(cleanFull));
            if (isExact) {
              exactMatches.push({ id: i, progress: 1 });
            }
          }
          if (exactMatches.length === 1) {
            setActiveId(exactMatches[0].id);
            setSubProgress(exactMatches[0].progress);
            setStatus('listening');
            onRelocated?.();
            return;
          }
        }
      }

      setStatus('paused_offscript');
    },
    [activeId, segments, isWordBased]
  );

  const jumpToSegment = useCallback((id: number) => {
    setActiveId(id);
    setSubProgress(0);
  }, []);

  return { activeId, subProgress, jumpToSegment, status, matchSpokenText };
}
