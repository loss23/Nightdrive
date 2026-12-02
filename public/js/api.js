// Picks live Firebase or demo mode depending on whether firebase-config.js has been filled in.
import { firebaseConfig } from '../firebase-config.js';

export const LIVE = !!firebaseConfig.apiKey;
export const api = (await import(LIVE ? './api-firebase.js' : './api-demo.js')).api;
