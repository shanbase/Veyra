// Voice-message payload codec.
//
// Wire format stored in messages.image_url as a JSON array element:
//   audio:<url>[:<peaksCsv>]:<durationSeconds>
//
// - <url> may itself contain colons (https://, blob:) so parsing works from
//   the END: the last colon separates the duration, and an optional
//   comma-separated peaks segment sits before it.
// - <peaksCsv> is the recorded waveform (integers 1-10). Requiring at least
//   8 comma-separated values keeps plain URLs from being misparsed.
// - Duration stays LAST so older clients that only read the final segment
//   still get a sane duration; they just ignore the waveform.

const PEAKS_RE = /^\d{1,2}(,\d{1,2}){7,}$/;
const DURATION_RE = /^\d+(\.\d+)?$/;

export interface AudioBody {
  url: string;
  duration?: number;
  peaks?: number[];
}

export function buildAudioBody(url: string, duration?: number, peaks?: number[]): string {
  let body = url;
  // Peaks are only meaningful alongside a duration — never emit a trailing
  // peaks segment that legacy parsers would mistake for the duration.
  if (peaks && peaks.length > 0 && duration != null) {
    body += ":" + peaks.join(",");
  }
  if (duration != null) {
    body += ":" + Math.round(duration);
  }
  return body;
}

export function parseAudioBody(body: string): AudioBody {
  let url = body;
  let duration: number | undefined;
  let peaks: number[] | undefined;

  const lastColon = body.lastIndexOf(":");
  if (lastColon > 0) {
    const tail = body.slice(lastColon + 1);
    if (DURATION_RE.test(tail)) {
      duration = Number(tail);
      const before = body.slice(0, lastColon);
      const prevColon = before.lastIndexOf(":");
      if (prevColon > 0) {
        const candidate = before.slice(prevColon + 1);
        if (PEAKS_RE.test(candidate)) {
          peaks = candidate.split(",").map(Number);
          url = before.slice(0, prevColon);
        } else {
          url = before;
        }
      } else {
        url = before;
      }
    }
  }
  return { url, duration, peaks };
}
