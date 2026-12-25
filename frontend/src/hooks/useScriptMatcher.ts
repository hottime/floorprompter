import { useState, useCallback } from 'react';

export type SupportedLang = 'ko-KR' | 'en-US' | 'ja-JP' | 'zh-CN';

export interface ScriptSegment {
  id: number;
  text: string;
  breakAfter?: boolean;
  paragraphGap?: boolean;
}

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
  'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
  'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'once', 'here', 'there', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',
  'can', 'will', 'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were',
  'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did',
  'doing', 'of', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me',
  'my', 'we', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'they',
  'them', 'their', 'what', 'which', 'who', 'whom', 'as', 'until', 'while'
]);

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

const normalizeSyllable = (str: string) =>
  str.replace(/[^가-힣\u3040-\u30ff\u4e00-\u9fffa-zA-Z0-9]/g, '').toLowerCase();

// 일본어·중국어에서 문장마다 반복되는 흔한 어미/기능어 제거
const cleanCjkFiller = (str: string, lang: SupportedLang) => {
  const base = normalizeSyllable(str);
  if (lang === 'ja-JP') {
    return base.replace(/(ですね|ですよ|でした|ました|ですが|ます|です|こと|という|ている|ていた)/g, '');
  }
  if (lang === 'zh-CN') {
    return base.replace(/(的是|了一个|我们|你们|他们|这个|那个|可以|因为|所以|但是|然后|如果)/g, '');
  }
  return base;
};

const tokenizeEnAll = (str: string) =>
  str
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

const tokenizeEnKeywords = (str: string) =>
  tokenizeEnAll(str).filter((w) => w.length >= 3 && !EN_STOPWORDS.has(w));

function matchSyllableSegment(spokenTail: string, target: string, lang: SupportedLang) {
  const sRaw = cleanCjkFiller(spokenTail, lang);
  const tRaw = cleanCjkFiller(target, lang);
  // 기능어 제거 후 너무 짧아지면 원본 정규화 문자열로 폴백
  const s = sRaw.length >= 2 ? sRaw : normalizeSyllable(spokenTail);
  const t = tRaw.length >= 2 ? tRaw : normalizeSyllable(target);

  if (s.length < 2 || t.length < 2) return { score: 0, progress: 0, matchedUnits: 0 };

  const directIdx = t.indexOf(s);
  if (directIdx !== -1) {
    return {
      score: 1.0,
      progress: Math.min(1, (directIdx + s.length) / t.length),
      matchedUnits: s.length,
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
    matchedUnits: matchCount + 1,
  };
}

function matchEnglishSegment(spokenText: string, target: string) {
  const sKeywords = tokenizeEnKeywords(spokenText).slice(-7);
  const tKeywords = tokenizeEnKeywords(target);
  const tAllWords = tokenizeEnAll(target);

  if (tKeywords.length === 0) {
    const sAll = tokenizeEnAll(spokenText).slice(-4);
    if (sAll.length === 0 || tAllWords.length === 0) return { score: 0, progress: 0, matchedUnits: 0 };
    const phrase = sAll.join(' ');
    const targetStr = tAllWords.join(' ');
    return targetStr.includes(phrase)
      ? { score: 0.9, progress: 1, matchedUnits: sAll.length }
      : { score: 0, progress: 0, matchedUnits: 0 };
  }

  if (sKeywords.length === 0) return { score: 0, progress: 0, matchedUnits: 0 };

  let matchCount = 0;
  let lastKwIdx = 0;
  let lastMatchedWord = '';

  for (const kw of sKeywords) {
    const foundIdx = tKeywords.indexOf(kw, lastKwIdx);
    if (foundIdx !== -1) {
      matchCount++;
      lastKwIdx = foundIdx + 1;
      lastMatchedWord = kw;
    }
  }

  const spokenRatio = matchCount / sKeywords.length;
  const targetCoverage = matchCount / Math.min(tKeywords.length, 6);
  const combinedScore = spokenRatio * 0.7 + targetCoverage * 0.3;

  let progress = 0;
  if (lastMatchedWord) {
    const wordPos = tAllWords.lastIndexOf(lastMatchedWord);
    if (wordPos !== -1) {
      progress = Math.min(1, (wordPos + 1) / tAllWords.length);
    }
  }

  return {
    score: combinedScore,
    progress,
    matchedUnits: matchCount,
  };
}

export function useScriptMatcher(segments: ScriptSegment[], lang: SupportedLang) {
  const [activeId, setActiveId] = useState<number>(0);
  const [subProgress, setSubProgress] = useState<number>(0);
  const [status, setStatus] = useState<'listening' | 'paused_offscript'>('listening');

  const isEnglish = lang === 'en-US';
  const isCjkForeign = lang === 'ja-JP' || lang === 'zh-CN';
  // 영어·일본어·중국어는 모두 보수적 전진(1문장씩 안전하게 전환) 적용
  const isStrictLang = isEnglish || isCjkForeign;

  const matchSpokenText = useCallback(
    (
      fullTranscript: string,
      visibleStart?: number,
      visibleEnd?: number,
      isManualMode?: boolean,
      onRelocated?: () => void
    ) => {
      if (!segments.length || !fullTranscript.trim()) return;

      const tailLen = isCjkForeign ? 18 : 14;
      const matchFn = (target: string) =>
        isEnglish
          ? matchEnglishSegment(fullTranscript, target)
          : matchSyllableSegment(normalizeSyllable(fullTranscript).slice(-tailLen), target, lang);

      // 수동 스크롤 중일 때는 현재 화면 내 문장만 탐색
      if (isManualMode && visibleStart !== undefined && visibleEnd !== undefined) {
        let visId = -1;
        let visScore = 0;
        let visProgress = 0;

        for (let i = Math.max(0, visibleStart); i <= Math.min(segments.length - 1, visibleEnd); i++) {
          if (i === activeId) continue;
          const { score, progress, matchedUnits } = matchFn(segments[i].text);
          const minUnits = isEnglish ? 3 : isCjkForeign ? 4 : 2;
          if (matchedUnits >= minUnits && score > visScore) {
            visScore = score;
            visId = i;
            visProgress = progress;
          }
        }

        const threshold = isEnglish ? 0.72 : isCjkForeign ? 0.65 : 0.42;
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

      // 1단계: 현재 문장 및 다음 문장 추적
      const lookAhead = isStrictLang ? 1 : 3;
      const localEnd = Math.min(activeId + lookAhead, segments.length - 1);

      const currentMatch = matchFn(segments[activeId].text);
      const currentThreshold = isEnglish ? 0.45 : isCjkForeign ? 0.45 : 0.38;

      if (currentMatch.score >= currentThreshold) {
        setSubProgress((prev) => Math.max(prev, currentMatch.progress));
        setStatus('listening');
        // 외래어(영·일·중)는 현재 문장을 80% 이상 읽었을 때만 다음 문장으로 넘어감
        if (isStrictLang && currentMatch.progress < 0.8) {
          return;
        }
      }

      let bestId = activeId;
      let bestScore = 0;
      let bestProgress = 0;
      let bestUnits = 0;

      for (let i = activeId + 1; i <= localEnd; i++) {
        const { score, progress, matchedUnits } = matchFn(segments[i].text);
        if (score > bestScore) {
          bestScore = score;
          bestId = i;
          bestProgress = progress;
          bestUnits = matchedUnits;
        }
      }

      const nextThreshold = isEnglish ? 0.72 : isCjkForeign ? 0.65 : 0.38;
      const minRequiredUnits = isEnglish ? 3 : isCjkForeign ? 4 : 1;

      if (bestId > activeId && bestScore >= nextThreshold && bestUnits >= minRequiredUnits) {
        setActiveId(bestId);
        setSubProgress(bestProgress);
        setStatus('listening');
        return;
      }

      if (currentMatch.score >= currentThreshold) {
        setStatus('listening');
        return;
      }

      // 2단계: 엄격한 건너뛰기 (뒤쪽에서 100% 일치 + 중복 0개일 때만)
      if (isEnglish) {
        const sAllWords = tokenizeEnAll(fullTranscript);
        const sKeywords = tokenizeEnKeywords(fullTranscript);
        if (sAllWords.length >= 6 && sKeywords.length >= 3) {
          const phrase = sAllWords.slice(-6).join(' ');
          const exactMatches: number[] = [];
          for (let i = activeId + 1; i < segments.length; i++) {
            if (tokenizeEnAll(segments[i].text).join(' ').includes(phrase)) {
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
        const minJumpLen = isCjkForeign ? 8 : 6;
        if (cleanFull.length >= minJumpLen) {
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
    [activeId, segments, lang, isEnglish, isCjkForeign, isStrictLang]
  );

  const jumpToSegment = useCallback((id: number) => {
    setActiveId(id);
    setSubProgress(0);
  }, []);

  return { activeId, subProgress, jumpToSegment, status, matchSpokenText };
}
