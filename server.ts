import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function extractYoutubeVideoId(url: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match?.[1]) return match[1];
  }
  return null;
}

interface RawCaptionSegment {
  start: number;
  end: number;
  text: string;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
  name?: { simpleText?: string };
}

/**
 * Fetches YouTube's built-in timedtext captions directly without any API key.
 */
async function fetchYoutubeTranscript(youtubeUrl: string): Promise<{
  videoId: string;
  title: string;
  language: string;
  segments: RawCaptionSegment[];
}> {
  const videoId = extractYoutubeVideoId(youtubeUrl);
  if (!videoId) {
    throw new Error('URL do YouTube inválida. Informe um link válido (ex: youtube.com/watch?v=...).');
  }

  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=pt-BR`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    },
  });

  if (!watchRes.ok) {
    throw new Error(`Não foi possível acessar a página do YouTube (status ${watchRes.status}).`);
  }

  const html = await watchRes.text();

  const titleMatch = html.match(/<title>(.*?)<\/title>/);
  const title = titleMatch?.[1]?.replace(/\s*-\s*YouTube$/, '').trim() || `YouTube (${videoId})`;

  let captionTracks: CaptionTrack[] | null = null;
  const tracksMatch = html.match(
    /"captionTracks":(\[.*?\])(?:,"audioTracks"|,"translationLanguages"|,"defaultAudioTrackIndex")/
  );
  if (tracksMatch?.[1]) {
    try {
      captionTracks = JSON.parse(tracksMatch[1]);
    } catch {
      captionTracks = null;
    }
  }

  if (!captionTracks || captionTracks.length === 0) {
    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    if (apiKeyMatch?.[1]) {
      const playerRes = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${apiKeyMatch[1]}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoId,
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38',
                hl: 'pt',
                gl: 'BR',
              },
            },
          }),
        }
      );

      if (playerRes.ok) {
        const playerData = (await playerRes.json()) as {
          captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
        };
        captionTracks =
          playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? null;
      }
    }
  }

  if (!captionTracks || captionTracks.length === 0) {
    throw new Error(
      'Este vídeo do YouTube não possui legendas públicas disponíveis. Use o botão "Copiar Prompt" e envie o vídeo no Gemini Chat.'
    );
  }

  const preferredTrack =
    captionTracks.find((t) => t.languageCode.startsWith('pt') && t.kind !== 'asr') ||
    captionTracks.find((t) => t.languageCode.startsWith('pt')) ||
    captionTracks.find((t) => t.languageCode.startsWith('en') && t.kind !== 'asr') ||
    captionTracks.find((t) => t.languageCode.startsWith('en')) ||
    captionTracks[0];

  const captionUrl = new URL(preferredTrack.baseUrl);
  captionUrl.searchParams.set('fmt', 'json3');

  const captionRes = await fetch(captionUrl.toString());
  if (!captionRes.ok) {
    throw new Error('Falha ao baixar a faixa de legendas do YouTube.');
  }

  const captionJson = (await captionRes.json()) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };

  const segments: RawCaptionSegment[] = [];
  for (const ev of captionJson.events || []) {
    if (!ev.segs || typeof ev.tStartMs !== 'number') continue;
    const text = ev.segs
      .map((s) => s.utf8 || '')
      .join('')
      .replace(/\n+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === '[Música]' || text === '[Music]') continue;

    const start = ev.tStartMs / 1000;
    const duration = (ev.dDurationMs || 2000) / 1000;
    segments.push({
      start: Number(start.toFixed(2)),
      end: Number((start + duration).toFixed(2)),
      text,
    });
  }

  if (segments.length === 0) {
    throw new Error('A faixa de legendas do YouTube veio vazia.');
  }

  return {
    videoId,
    title,
    language: preferredTrack.languageCode,
    segments,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Zero-API YouTube built-in caption extractor
  app.post('/api/youtube/transcript', async (req, res) => {
    try {
      const { youtubeUrl } = req.body as { youtubeUrl?: string };
      if (!youtubeUrl) {
        return res.status(400).json({ error: 'Informe a URL do YouTube.' });
      }
      const data = await fetchYoutubeTranscript(youtubeUrl);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Erro ao buscar transcrição do YouTube.';
      res.status(422).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
