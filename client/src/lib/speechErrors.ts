/** Turns a recognition error code into something a person can act on. */
export function recognitionError(code: string): Error | null {
  switch (code) {
    case 'no-speech':
    case 'aborted':
      return null; // nothing was said: just carry on
    case 'not-allowed':
    case 'service-not-allowed':
      return new DOMException('Microphone blocked', 'NotAllowedError');
    case 'audio-capture':
      return new DOMException('No microphone', 'NotFoundError');
    case 'network':
      return new Error(
        "Your browser's speech recognition needs an internet connection (Chrome sends the audio to Google). Add an OpenAI key in Settings to use Whisper instead.",
      );
    case 'language-not-supported':
      return new Error("Your browser can't recognize speech in this language. Try OpenAI speech in Settings.");
    default:
      return new Error(`Speech recognition failed (${code}).`);
  }
}
