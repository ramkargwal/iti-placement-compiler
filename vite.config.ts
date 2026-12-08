import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type {IncomingMessage, ServerResponse} from 'http';
import path from 'path';
import {defineConfig} from 'vite';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
}

function isLikelyHtmlBuffer(buf: Uint8Array): boolean {
  const sampleLen = Math.min(buf.byteLength, 512);
  const head = Buffer.from(buf.buffer, buf.byteOffset, sampleLen)
    .toString('utf-8')
    .trim()
    .toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.includes('<head>') ||
    head.includes('<body') ||
    head.includes('google drive - quota') ||
    head.includes('accounts.google.com/v3/signin')
  );
}

async function fetchValidDriveCandidate(url: string, timeoutMs = 12000): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: {'User-Agent': BROWSER_UA, Accept: '*/*'},
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const arrBuf = await resp.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength < 10) return null;
    const uint8 = new Uint8Array(arrBuf);

    if (isLikelyHtmlBuffer(uint8)) {
      const htmlText = Buffer.from(arrBuf).toString('utf-8');
      const uuidMatch = htmlText.match(/name="uuid"\s+value="([^"]+)"/i);
      const idMatch = htmlText.match(/name="id"\s+value="([^"]+)"/i);
      if (uuidMatch && idMatch) {
        const confirmUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
          idMatch[1],
        )}&export=download&confirm=t&uuid=${encodeURIComponent(uuidMatch[1])}`;
        const resp2 = await fetch(confirmUrl, {
          headers: {'User-Agent': BROWSER_UA, Accept: '*/*'},
          redirect: 'follow',
          signal: controller.signal,
        });
        if (resp2.ok) {
          const arrBuf2 = await resp2.arrayBuffer();
          const uint82 = new Uint8Array(arrBuf2);
          if (uint82.byteLength >= 10 && !isLikelyHtmlBuffer(uint82)) {
            return Buffer.from(arrBuf2);
          }
        }
      }
      return null;
    }

    return Buffer.from(arrBuf);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadSingleDriveFileFast(
  fileId: string,
  kind: 'sheet' | 'file' | 'unknown' = 'unknown',
): Promise<Buffer | null> {
  const directBinUrl = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
  const fallbackBinUrl = `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`;
  const sheetXlsxUrl = `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx`;
  const sheetCsvUrl = `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv`;

  // Race direct file download and Google Sheets export simultaneously for instant response
  const primaryUrls =
    kind === 'sheet'
      ? [sheetXlsxUrl, directBinUrl]
      : [directBinUrl, sheetXlsxUrl];

  try {
    const firstWave = await Promise.any(
      primaryUrls.map(async (u) => {
        const buf = await fetchValidDriveCandidate(u, 10000);
        if (!buf) throw new Error('Invalid buffer');
        return buf;
      }),
    );
    if (firstWave) return firstWave;
  } catch {
    // Fallback wave if primary race failed
  }

  for (const fallbackUrl of [fallbackBinUrl, sheetCsvUrl]) {
    const buf = await fetchValidDriveCandidate(fallbackUrl, 10000);
    if (buf) return buf;
  }
  return null;
}

interface DiscoveredDriveFile {
  id: string;
  name: string;
  kind: 'sheet' | 'file' | 'unknown';
}

async function discoverDriveFolderFilesFast(folderId: string): Promise<DiscoveredDriveFile[]> {
  const discovered = new Map<string, DiscoveredDriveFile>();
  const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;

  try {
    const resp = await fetch(embedUrl, {
      headers: {'User-Agent': BROWSER_UA},
      redirect: 'follow',
    });
    if (resp.ok) {
      const html = await resp.text();
      const entryBlocks = html.split(/<div[^>]+class="[^"]*flip-entry[^"]*"/i).slice(1);
      for (const block of entryBlocks) {
        const idAttrMatch = block.match(/id="entry-([a-zA-Z0-9_-]{15,})"/i);
        const hrefMatch = block.match(/<a[^>]+href="([^"]+)"/i);
        const href = hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : '';
        if (/\/folders\//i.test(href)) continue;

        const hrefFileIdMatch = href.match(/\/(?:file|spreadsheets)\/d\/([a-zA-Z0-9_-]{15,})/i);
        const fileId = (idAttrMatch && idAttrMatch[1]) || (hrefFileIdMatch && hrefFileIdMatch[1]) || '';
        if (!fileId || fileId === folderId) continue;

        const titleMatch = block.match(/<div[^>]+class="[^"]*flip-entry-title[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        const rawTitle = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '') : '';
        const cleanTitle = decodeHtmlEntities(rawTitle) || `Drive_${fileId.slice(0, 6)}.xlsx`;

        const lowerTitle = cleanTitle.toLowerCase();
        if (
          lowerTitle.endsWith('.pdf') ||
          lowerTitle.endsWith('.jpg') ||
          lowerTitle.endsWith('.jpeg') ||
          lowerTitle.endsWith('.png') ||
          lowerTitle.endsWith('.zip')
        ) {
          continue;
        }

        const kind: 'sheet' | 'file' | 'unknown' = /\/spreadsheets\/d\//i.test(href)
          ? 'sheet'
          : /\/file\/d\//i.test(href)
          ? 'file'
          : 'unknown';

        if (!discovered.has(fileId)) {
          discovered.set(fileId, {id: fileId, name: cleanTitle, kind});
        }
      }
    }
  } catch {
    // Ignore and proceed to fallback if needed
  }

  if (discovered.size === 0) {
    try {
      const folderPageUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
      const resp = await fetch(folderPageUrl, {
        headers: {'User-Agent': BROWSER_UA},
        redirect: 'follow',
      });
      if (resp.ok) {
        const rawHtml = await resp.text();
        const matches = rawHtml.matchAll(/\/(file|spreadsheets)\/d\/([a-zA-Z0-9_-]{20,})/g);
        for (const m of matches) {
          const typeStr = m[1];
          const fId = m[2];
          if (fId && fId !== folderId && !discovered.has(fId)) {
            discovered.set(fId, {
              id: fId,
              name: `Drive_${fId.slice(0, 6)}.xlsx`,
              kind: typeStr === 'spreadsheets' ? 'sheet' : 'file',
            });
          }
        }
      }
    } catch {
      // Ignore fallback errors
    }
  }

  return Array.from(discovered.values());
}

async function handleApiMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): Promise<void> {
  if (!req.url || !req.url.startsWith('/api/')) {
    next();
    return;
  }

  const parsedUrl = new URL(req.url, 'http://localhost:3000');

  // 1. Fast Parallel Google Drive Folder Scan + Download
  if (parsedUrl.pathname === '/api/drive-folder-download') {
    const folderId = (parsedUrl.searchParams.get('folderId') || '').trim();
    if (!folderId) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ok: false, error: 'Missing folderId'}));
      return;
    }

    try {
      const filesMeta = await discoverDriveFolderFilesFast(folderId);
      const downloadedFiles = await Promise.all(
        filesMeta.map(async (meta) => {
          const buf = await downloadSingleDriveFileFast(meta.id, meta.kind);
          if (!buf) return null;
          return {
            id: meta.id,
            name: meta.name,
            base64: buf.toString('base64'),
          };
        }),
      );

      const validFiles = downloadedFiles.filter(Boolean);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          discoveredCount: filesMeta.length,
          files: validFiles,
        }),
      );
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ok: false, error: String(err)}));
    }
    return;
  }

  // 2. Fast Single Google Drive File Download
  if (parsedUrl.pathname === '/api/drive-file-download') {
    const fileId = (parsedUrl.searchParams.get('fileId') || '').trim();
    const name = (parsedUrl.searchParams.get('name') || `Drive_${fileId.slice(0, 6)}.xlsx`).trim();
    if (!fileId) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ok: false, error: 'Missing fileId'}));
      return;
    }

    try {
      const buf = await downloadSingleDriveFileFast(fileId, 'unknown');
      if (!buf) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ok: false, error: 'Could not download file'}));
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          file: {
            id: fileId,
            name,
            base64: buf.toString('base64'),
          },
        }),
      );
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ok: false, error: String(err)}));
    }
    return;
  }

  // 3. Fast Binary-Safe Remote URL Proxy
  if (parsedUrl.pathname === '/api/remote-proxy') {
    const targetUrl = (parsedUrl.searchParams.get('url') || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      res.statusCode = 400;
      res.end('Invalid URL');
      return;
    }
    try {
      const resp = await fetch(targetUrl, {
        headers: {'User-Agent': BROWSER_UA, Accept: '*/*'},
        redirect: 'follow',
      });
      res.statusCode = resp.status;
      const ct = resp.headers.get('content-type');
      if (ct) res.setHeader('Content-Type', ct);
      const arrBuf = await resp.arrayBuffer();
      res.end(Buffer.from(arrBuf));
    } catch (err) {
      res.statusCode = 502;
      res.end(String(err));
    }
    return;
  }

  next();
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'fast-remote-drive-proxy',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            void handleApiMiddleware(req, res, next);
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            void handleApiMiddleware(req, res, next);
          });
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

