import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { DEFAULT_JITSI_CONFIG } from '@jitsideck/shared';
import { env } from '../config/env.js';
import { requirePermission } from '../services/auth.service.js';
import { getStoredSettings } from '../services/jitsi-jwt.service.js';
import { findRoomByIdOrSlug } from '../services/room-mapper.js';

const TRANSPARENT_LOGO_DATA_URI =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxIiBoZWlnaHQ9IjEiLz4=';

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const uploadSchema = z.object({
  filename: z.string().max(180).optional(),
  dataUrl: z.string().min(30).max(7_500_000),
});

function getBackgroundsDir(): string {
  const baseDir =
    env.databasePath === ':memory:'
      ? path.join(env.workspaceRoot, 'data')
      : path.dirname(path.resolve(env.databasePath));
  const dir = path.join(baseDir, 'backgrounds');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function normalizeHex(input: string | undefined, fallback: string): string {
  if (!input) return fallback;
  const trimmed = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function shiftHex(hex: string, amount: number): string {
  const clean = normalizeHex(hex, '#0f172a').slice(1);
  const r = Math.max(0, Math.min(255, parseInt(clean.slice(0, 2), 16) + amount));
  const g = Math.max(0, Math.min(255, parseInt(clean.slice(2, 4), 16) + amount));
  const b = Math.max(0, Math.min(255, parseInt(clean.slice(4, 6), 16) + amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const a = normalizeHex(hexA, '#0f172a').slice(1);
  const b = normalizeHex(hexB, '#ffffff').slice(1);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(parseInt(a.slice(0, 2), 16) * (1 - t) + parseInt(b.slice(0, 2), 16) * t);
  const g = Math.round(parseInt(a.slice(2, 4), 16) * (1 - t) + parseInt(b.slice(2, 4), 16) * t);
  const bl = Math.round(parseInt(a.slice(4, 6), 16) * (1 - t) + parseInt(b.slice(4, 6), 16) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function isLightHex(hex: string): boolean {
  const clean = normalizeHex(hex, '#0f172a').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

function extractSlugFromFqn(raw: string | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // keep raw
  }
  const withoutQuery = decoded.split('?')[0].split('#')[0];
  const segments = withoutQuery.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const last = segments[segments.length - 1];
  return last.split('@')[0]?.trim() || null;
}

function resolvePublicBaseUrl(requestUrlOrigin: string): string {
  const settings = getStoredSettings();
  const configured = settings.appPublicUrl?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  return requestUrlOrigin.replace(/\/+$/, '');
}

export async function brandingRoutes(app: FastifyInstance): Promise<void> {
  // Jitsi Meet brandingDataUrl endpoint: GET /api/branding?conferenceFqn=<roomSlug>
  app.get('/api/branding', async (request, reply) => {
    const query = request.query as { conferenceFqn?: string; room?: string } | undefined;
    const slug = extractSlugFromFqn(query?.room || query?.conferenceFqn);
    const room = slug ? findRoomByIdOrSlug(slug) : null;
    const cfg = room?.effectiveConfig ?? DEFAULT_JITSI_CONFIG;

    const proto = (request.headers['x-forwarded-proto'] as string) || request.protocol || 'https';
    const host = (request.headers['x-forwarded-host'] as string) || request.headers.host || 'localhost';
    const baseUrl = resolvePublicBaseUrl(`${proto}://${host}`);

    const bgColor = normalizeHex(cfg.themeBackground, DEFAULT_JITSI_CONFIG.themeBackground);
    const surface01 = bgColor;
    const surface02 = normalizeHex(cfg.themeSurface, DEFAULT_JITSI_CONFIG.themeSurface);
    const lightSurface = isLightHex(surface02);
    const surface03 = shiftHex(surface02, lightSurface ? -14 : 16);
    const surface04 = shiftHex(surface02, lightSurface ? -24 : 28);
    const borderColor = shiftHex(surface02, lightSurface ? -32 : 34);

    const accent = normalizeHex(cfg.themeAccent, DEFAULT_JITSI_CONFIG.themeAccent);
    const accentHover = shiftHex(accent, 18);
    const accentActive = shiftHex(accent, -16);

    const text01 = normalizeHex(cfg.themeText, DEFAULT_JITSI_CONFIG.themeText);
    const text02 = mixHex(text01, surface02, 0.34);
    const text03 = mixHex(text01, surface02, 0.52);

    let bgImageUrl = `${baseUrl}/brand-bg.svg`;
    if (cfg.backgroundImageUrl?.trim()) {
      const rawUrl = cfg.backgroundImageUrl.trim();
      if (/^https?:\/\//i.test(rawUrl)) {
        bgImageUrl = rawUrl;
      } else if (rawUrl.startsWith('/')) {
        bgImageUrl = `${baseUrl}${rawUrl}`;
      }
    }

    const logoImageUrl = cfg.showBrandLogo
      ? `${baseUrl}/brand-logo.svg?v=2`
      : TRANSPARENT_LOGO_DATA_URI;

    reply.header('Cache-Control', 'no-cache');
    return {
      backgroundColor: bgColor,
      backgroundImageUrl: bgImageUrl,
      premeetingBackground: `url("${bgImageUrl}") center / cover no-repeat, ${bgColor}`,
      logoImageUrl,
      logoClickUrl: baseUrl,
      avatarBackgrounds: [
        accent,
        mixHex(accent, '#6366f1', 0.45),
        mixHex(accent, '#0ea5e9', 0.5),
        mixHex(accent, '#10b981', 0.5),
        surface04,
      ],
      customTheme: {
        palette: {
          uiBackground: surface01,
          ui01: surface02,
          ui02: surface03,
          ui03: borderColor,
          ui04: surface04,
          ui05: surface01,
          surface01,
          surface02,
          surface03,
          surface04,
          surface05: surface04,
          action01: accent,
          action01Hover: accentHover,
          action01Active: accentActive,
          hover01: accentHover,
          active01: accentActive,
          focus01: accent,
          action02: surface03,
          action02Hover: surface04,
          action02Active: borderColor,
          hover02: surface04,
          active02: borderColor,
          text01,
          text02,
          text03,
          textColor01: text01,
          textColor02: text02,
          icon01: text01,
          icon02: text02,
          dialogBackground: surface02,
          dialogOverlay: surface03,
          dialogBorder: borderColor,
          dialogText: text01,
          dialogSecondaryText: text02,
          chatBackground: surface02,
          chatInputBackground: surface03,
          chatInputBorder: borderColor,
          chatLink: accent,
          filmstripBackground: surface02,
          thumbnailBackground: surface03,
          largeVideoBackground: surface01,
          prejoinPreviewBackground: surface01,
          prejoinActionButtonPrimary: accent,
          prejoinActionButtonPrimaryHover: accentHover,
        },
      },
    };
  });

  // Upload a custom room background image (PNG/JPG/WebP/SVG, up to 5 MB)
  app.post(
    '/api/branding/upload',
    {
      bodyLimit: 8 * 1024 * 1024,
      preHandler: requirePermission('canCreateRooms'),
    },
    async (request, reply) => {
      const parsed = uploadSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid image payload' });
      }

      const match = /^data:(image\/(?:png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/.exec(
        parsed.data.dataUrl.trim(),
      );
      if (!match) {
        return reply
          .code(400)
          .send({ error: 'Only PNG, JPG, WebP, or SVG images are supported' });
      }

      const mime = match[1].toLowerCase();
      const ext = MIME_TO_EXT[mime];
      const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
        return reply.code(400).send({ error: 'Image size must be up to 5 MB' });
      }

      const dir = getBackgroundsDir();
      const storedName = `bg_${nanoid(12)}.${ext}`;
      fs.writeFileSync(path.join(dir, storedName), buf);

      return reply.code(201).send({
        url: `/api/branding/assets/${storedName}`,
        filename: storedName,
        sizeBytes: buf.length,
      });
    },
  );

  // Serve uploaded room background assets (public for Jitsi iframe, immutable cached)
  app.get('/api/branding/assets/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const safeName = path.basename(filename);
    if (!/^bg_[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg)$/.test(safeName)) {
      return reply.code(400).send({ error: 'Invalid filename' });
    }

    const fullPath = path.join(getBackgroundsDir(), safeName);
    if (!fs.existsSync(fullPath)) {
      return reply.code(404).send({ error: 'Image not found' });
    }

    const ext = path.extname(safeName).toLowerCase();
    const mime = EXT_TO_MIME[ext] ?? 'application/octet-stream';
    reply
      .header('Content-Type', mime)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('Cross-Origin-Resource-Policy', 'cross-origin');
    return reply.send(fs.createReadStream(fullPath));
  });
}
