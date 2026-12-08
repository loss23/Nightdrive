// Cloudflare Worker entry point. Files in public/ are served by Cloudflare's static assets before
// this code runs; anything else (the payment API) comes here. The API logic lives in app.js.
import { handleRequest, handleScheduled, handlePreview, isPreview } from './app.js';

const API = /^\/(api\/|stripe-webhook$)/;

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (API.test(pathname) || !env.ASSETS) return handleRequest(req, env);
    if (req.method === 'GET' && isPreview(pathname)) return handlePreview(req, env);
    return env.ASSETS.fetch(req);
  },
  scheduled(event, env, ctx) { ctx.waitUntil(handleScheduled(env)); },
};
