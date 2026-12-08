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

function isErrorOrConfirmHtmlBuffer(
  buf: Uint8Array,
  contentDisposition = '',
): {isErrorHtml: boolean; confirmUuid?: string; confirmId?: string} {
  // Binary ZIP (.xlsx) or OLE2 (.xls) headers are never HTML error pages
  if (
    buf.byteLength >= 4 &&
    ((buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0))
  ) {
    return {isErrorHtml: false};
  }

  const sampleLen = Math.min(buf.byteLength, 4096);
  const sampleText = Buffer.from(buf.buffer, buf.byteOffset, sampleLen).toString('utf-8');
  const lower = sampleText.trim().toLowerCase();

  const looksLikeHtml =
    lower.startsWith('<!doctype html') ||
    lower.startsWith('<html') ||
    lower.includes('<head>') ||
    lower.includes('<body') ||
    lower.includes('accounts.google.com') ||
    lower.includes('drive.usercontent.google.com/download');

  if (!looksLikeHtml) {
    return {isErrorHtml: false};
  }

  // Check if this is a Google Drive large-file / virus-scan confirmation page
  const fullHtml = Buffer.from(buf.buffer, buf.byteOffset, Math.min(buf.byteLength, 32768)).toString('utf-8');
  const uuidMatch =
    fullHtml.match(/name="uuid"\s+value="([^"]+)"/i) ||
    fullHtml.match(/value="([^"]+)"\s+name="uuid"/i);
  const idMatch =
    fullHtml.match(/name="id"\s+value="([^"]+)"/i) ||
    fullHtml.match(/value="([^"]+)"\s+name="id"/i);
  if (uuidMatch && idMatch) {
    return {
      isErrorHtml: true,
      confirmUuid: uuidMatch[1],
      confirmId: idMatch[1],
    };
  }

  // Check if it is an HTML-table .xls spreadsheet exported from the ITI ERP portal
  const fullLower = fullHtml.toLowerCase();
  const isItiHtmlSpreadsheet =
    fullLower.includes('<table') &&
    (fullLower.includes('name of student') ||
      fullLower.includes('student name') ||
      fullLower.includes('name of trade') ||
      fullLower.includes('trade name') ||
      fullLower.includes('college name') ||
      fullLower.includes('student status') ||
      /attachment/i.test(contentDisposition));

  if (isItiHtmlSpreadsheet && !fullLower.includes('linkloadermodaloverlay')) {
    return {isErrorHtml: false};
  }

  return {isErrorHtml: true};
}

function extractFilenameFromContentDisposition(cdHeader: string | null): string {
  if (!cdHeader) return '';
  const utf8Match = cdHeader.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fall through
    }
  }
  const quotedMatch = cdHeader.match(/filename="([^"]+)"/i) || cdHeader.match(/filename=([^;\r\n]+)/i);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

async function fetchValidDriveCandidate(
  url: string,
  timeoutMs = 12000,
): Promise<{buffer: Buffer; fileName: string} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: {'User-Agent': BROWSER_UA, Accept: '*/*'},
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const cd = resp.headers.get('content-disposition') || '';
    const arrBuf = await resp.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength < 10) return null;
    const uint8 = new Uint8Array(arrBuf);

    const check = isErrorOrConfirmHtmlBuffer(uint8, cd);
    if (check.isErrorHtml) {
      if (check.confirmUuid && check.confirmId) {
        const confirmUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
          check.confirmId,
        )}&export=download&confirm=t&uuid=${encodeURIComponent(check.confirmUuid)}`;
        const resp2 = await fetch(confirmUrl, {
          headers: {'User-Agent': BROWSER_UA, Accept: '*/*'},
          redirect: 'follow',
          signal: controller.signal,
        });
        if (resp2.ok) {
          const cd2 = resp2.headers.get('content-disposition') || cd;
          const arrBuf2 = await resp2.arrayBuffer();
          const uint82 = new Uint8Array(arrBuf2);
          const check2 = isErrorOrConfirmHtmlBuffer(uint82, cd2);
          if (uint82.byteLength >= 10 && !check2.isErrorHtml) {
            return {
              buffer: Buffer.from(arrBuf2),
              fileName: extractFilenameFromContentDisposition(cd2),
            };
          }
        }
      }
      return null;
    }

    return {
      buffer: Buffer.from(arrBuf),
      fileName: extractFilenameFromContentDisposition(cd),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadSingleDriveFileFast(
  fileId: string,
  kind: 'sheet' | 'file' | 'unknown' = 'unknown',
): Promise<{buffer: Buffer; fileName: string} | null> {
  const directBinUrl = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
  const fallbackBinUrl = `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`;
  const sheetXlsxUrl = `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx`;
  const sheetCsvUrl = `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv`;

  const primaryUrls =
    kind === 'sheet'
      ? [sheetXlsxUrl, directBinUrl]
      : [directBinUrl, sheetXlsxUrl];

  try {
    const firstWave = await Promise.any(
      primaryUrls.map(async (u) => {
        const res = await fetchValidDriveCandidate(u, 10000);
        if (!res) throw new Error('Invalid buffer');
        return res;
      }),
    );
    if (firstWave) return firstWave;
  } catch {
    // Fallback wave if primary race failed
  }

  for (const fallbackUrl of [fallbackBinUrl, sheetCsvUrl]) {
    const res = await fetchValidDriveCandidate(fallbackUrl, 10000);
    if (res) return res;
  }
  return null;
}

interface DiscoveredDriveFile {
  id: string;
  name: string;
  kind: 'sheet' | 'file' | 'unknown';
}

function isSkippedNonSpreadsheetFile(name: string): boolean {
  const lower = name.toLowerCase().trim();
  return (
    lower.endsWith('.pdf') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.zip') ||
    lower.endsWith('.rar') ||
    lower.endsWith('.mp4') ||
    lower.endsWith('.docx') ||
    lower.endsWith('.pptx')
  );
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
      // Split ONLY on outer entry divs that carry id="entry-..." so child divs like flip-entry-info/title remain inside the block
      const entryBlocks = html.split(/(?=<div[^>]+id="entry-[a-zA-Z0-9_-]{15,}")/i);
      for (const block of entryBlocks) {
        const idAttrMatch = block.match(/id="entry-([a-zA-Z0-9_-]{15,})"/i);
        if (!idAttrMatch) continue;

        const hrefMatch = block.match(/<a[^>]+href="([^"]+)"/i);
        const href = hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : '';
        if (/\/folders\//i.test(href)) continue;

        const hrefFileIdMatch = href.match(/\/(?:file|spreadsheets)\/d\/([a-zA-Z0-9_-]{15,})/i);
        const fileId = idAttrMatch[1] || (hrefFileIdMatch && hrefFileIdMatch[1]) || '';
        if (!fileId || fileId === folderId) continue;

        const titleMatch = block.match(/<div[^>]+class="[^"]*flip-entry-title[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        const rawTitle = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '') : '';
        const cleanTitle = decodeHtmlEntities(rawTitle) || `Drive_${fileId.slice(0, 6)}.xlsx`;

        if (isSkippedNonSpreadsheetFile(cleanTitle)) continue;

        const kind: 'sheet' | 'file' | 'unknown' = /\/spreadsheets\/d\//i.test(href)
          ? 'sheet'
          : /\/file\/d\//i.test(href)
          ? 'file'
          : 'unknown';

        if (!discovered.has(fileId)) {
          discovered.set(fileId, {id: fileId, name: cleanTitle, kind});
        }
      }

      // Also scan all anchor tags in embeddedfolderview in case any entry format differs
      const anchorMatches = html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi);
      for (const m of anchorMatches) {
        const href = decodeHtmlEntities(m[1] || '');
        if (/\/folders\//i.test(href)) continue;
        const fIdMatch = href.match(/\/(file|spreadsheets)\/d\/([a-zA-Z0-9_-]{15,})/i);
        if (!fIdMatch) continue;
        const typeStr = fIdMatch[1].toLowerCase();
        const fId = fIdMatch[2];
        if (!fId || fId === folderId || discovered.has(fId)) continue;
        const innerText = decodeHtmlEntities((m[2] || '').replace(/<[^>]+>/g, '')) || `Drive_${fId.slice(0, 6)}.xlsx`;
        if (isSkippedNonSpreadsheetFile(innerText)) continue;
        discovered.set(fId, {
          id: fId,
          name: innerText,
          kind: typeStr === 'spreadsheets' ? 'sheet' : 'file',
        });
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
        const dataIdMatches = rawHtml.matchAll(/data-id="([a-zA-Z0-9_-]{20,})"/g);
        for (const m of dataIdMatches) {
          const fId = m[1];
          if (fId && fId !== folderId && !fId.startsWith('_') && !discovered.has(fId)) {
            discovered.set(fId, {
              id: fId,
              name: `Drive_${fId.slice(0, 6)}.xlsx`,
              kind: 'unknown',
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
          const downloaded = await downloadSingleDriveFileFast(meta.id, meta.kind);
          if (!downloaded) return null;
          const resolvedName =
            meta.name && !meta.name.startsWith('Drive_')
              ? meta.name
              : downloaded.fileName || meta.name;
          return {
            id: meta.id,
            name: resolvedName,
            base64: downloaded.buffer.toString('base64'),
          };
        }),
      );

      const validFiles = downloadedFiles.filter(Boolean);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('X-Remote-Proxy', '1');
      res.end(
        JSON.stringify({
          ok: true,
          discoveredCount: filesMeta.length,
          discoveredNames: filesMeta.map((m) => m.name),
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
      const downloaded = await downloadSingleDriveFileFast(fileId, 'unknown');
      if (!downloaded) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ok: false, error: 'Could not download file'}));
        return;
      }
      const resolvedName =
        name && !name.startsWith('Drive_') ? name : downloaded.fileName || name;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('X-Remote-Proxy', '1');
      res.end(
        JSON.stringify({
          ok: true,
          file: {
            id: fileId,
            name: resolvedName,
            base64: downloaded.buffer.toString('base64'),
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
      res.setHeader('X-Remote-Proxy', '1');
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

