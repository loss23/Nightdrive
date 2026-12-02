// Cloudflare Worker entry point for Nightdrive's payment API. The logic lives in app.js.
import { handleRequest } from './app.js';

export default {
  fetch: (req, env) => handleRequest(req, env),
};
