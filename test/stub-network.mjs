// No test reaches the network. The Cloudflare Web Analytics beacon (arcade#190) is a real third-party
// script whose report the local server's origin cannot send, so it is served as an empty script; the
// arcade's API answers from test/helpers/stub-arcade.mjs, as a player who has not signed in unless an
// `arcade` stub is given.
import { createStubArcade } from './helpers/stub-arcade.mjs';

export const ARCADE_URL = /^https:\/\/arcade\.adventurebuildr\.com\//;

export function stubNetwork(browser, arcade = createStubArcade()) {
  const stub = async (ctx) => {
    await ctx.route(/cloudflareinsights\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
    await ctx.route(ARCADE_URL, arcade.route);
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => { const ctx = await newContext(...args); await stub(ctx); return ctx; };
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...args) => { const page = await newPage(...args); await stub(page.context()); return page; };
  return browser;
}
