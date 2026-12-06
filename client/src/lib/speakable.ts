// What a voice should actually say: models sometimes add emoji or markdown even when
// asked not to, and speech engines read them out ("smiling face", "asterisk").

// Pictographs, flags and skin tones, plus the invisible joiners and variation marks that glue them together
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}]|\u{FE0F}|\u{200D}|\u{20E3}/gu;
const EMOTICON = /(^|\s)[:;=]-?[)(DPp]+(?=\s|$)/g;

export function speakable(text: string): string {
  return text
    .replace(EMOJI, '')
    .replace(EMOTICON, '$1')
    .replace(/\*\*|__|[*`#~]/g, '') // markdown emphasis, code, headings
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // [link](url) → link
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
