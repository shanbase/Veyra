const PEAKS_RE = /^\d{1,2}(,\d{1,2}){7,}$/;
const DURATION_RE = /^\d+(\.\d+)?$/;

export interface AudioBody {
  url: string;
  duration?: number;
  peaks?: number[];
}

export function buildAudioBody(url: string, duration?: number, peaks?: number[]): string {
  let body = url;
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
