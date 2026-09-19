// Worker entry: wires the real Cloudflare bindings into the app.

import { EmailMessage } from 'cloudflare:email';
import { createApp, createDigest } from './app.js';
import { senderAddress } from './lib.js';
import { d1Store } from './store.js';

async function turnstile(secret, token, ip) {
  if (!token || typeof token !== 'string') return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip && ip !== 'unknown') body.set('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  return res.ok && (await res.json()).success === true;
}

function deps(env) {
  const fromEmail = senderAddress(env.SITE_DOMAIN);
  return {
    store: d1Store(env.DB),
    verifyTurnstile: (token, ip) => turnstile(env.TURNSTILE_SECRET, token, ip),
    sendEmail: (raw) => env.MAIL.send(new EmailMessage(fromEmail, env.MOD_EMAIL, raw)),
    config: {
      modSecret: env.MOD_SECRET,
      modEmail: env.MOD_EMAIL,
      fromEmail,
      publicUrl: env.PUBLIC_URL,
      allowedOrigins: env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
    },
  };
}

export default {
  fetch(request, env) {
    return createApp(deps(env))(request);
  },

  // Daily cron (see wrangler.toml): re-announce anything still pending.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(createDigest(deps(env))().then(
      (r) => console.log('pending digest', JSON.stringify(r)),
      (err) => console.error('pending digest failed', err?.message ?? err),
    ));
  },
};
