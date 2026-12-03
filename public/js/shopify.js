// Shopify for artist merch: an artist connects their store with its public Storefront token, and their
// products show on their Nightdrive page. Cart and checkout run on Shopify, so payment, shipping and
// returns follow the artist's Shopify settings. Only the public Storefront token is used (never an Admin token).
const API_VERSION = '2026-10';
const ADMIN_TOKEN = /^(shpat_|shpss_|shpca_|shppa_)/;

export function cleanDomain(d) {
  return String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}
// Returns an error message, or '' when the settings look right.
export function checkSettings({ domain, token }) {
  if (!domain) return 'Enter your store address.';
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) return 'Use your store’s myshopify.com address, like your-store.myshopify.com.';
  if (!token) return 'Enter your Storefront access token.';
  if (ADMIN_TOKEN.test(token)) return 'That’s a private Admin token. Never share it. Use the public Storefront access token instead.';
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) return 'That doesn’t look like a Storefront access token.';
  return '';
}

function client({ domain, token }) {
  return async (query, variables) => {
    const res = await fetch(`https://${domain}/api/${API_VERSION}/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 || res.status === 403) throw new Error('Shopify didn’t accept that token.');
    if (res.status === 404) throw new Error('No Shopify store at that address.');
    if (!res.ok) throw new Error(`Shopify returned ${res.status}.`);
    const body = await res.json();
    if (body.errors?.length) throw new Error(body.errors[0].message);
    return body.data;
  };
}

const PRODUCT = 'nodes{id title handle onlineStoreUrl featuredImage{url(transform:{maxWidth:600}) altText} variants(first:30){nodes{id title availableForSale price{amount currencyCode}}}}';
const CART = 'id checkoutUrl totalQuantity cost{subtotalAmount{amount currencyCode}} lines(first:50){nodes{id quantity merchandise{... on ProductVariant{title product{title}}}}}';
export const shopMoney = m => new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currencyCode }).format(Number(m.amount));

// Used by "Test connection" in the Artist desk.
export async function testStore(cfg) {
  const d = await client(cfg)('{shop{name} products(first:1){nodes{id}}}');
  return { name: d.shop.name, hasProducts: d.products.nodes.length > 0 };
}

export async function loadProducts(cfg) {
  const api = client(cfg);
  const d = cfg.collection
    ? await api('query($h:String!){collection(handle:$h){products(first:24){' + PRODUCT + '}}}', { h: cfg.collection })
    : await api('{products(first:24, sortKey:BEST_SELLING){' + PRODUCT + '}}');
  const nodes = cfg.collection ? d.collection?.products?.nodes : d.products.nodes;
  return (nodes || []).filter(p => p.variants.nodes.length);
}

// A Shopify cart for one store, remembered on this device.
export function storeCart(cfg) {
  const api = client(cfg), key = `nd_shop_cart:${cfg.domain}`;
  const save = id => { try { id ? localStorage.setItem(key, id) : localStorage.removeItem(key); } catch {} };
  let cart = null;
  const mutate = async (name, sig, args, vars) => {
    const r = (await api(`mutation(${sig}){${name}(${args}){cart{${CART}} userErrors{message} warnings{message}}}`, vars))[name];
    const problem = [...(r.userErrors || []), ...(r.warnings || [])][0];
    if (r.cart) { cart = r.cart; save(cart.id); }
    if (problem) throw new Error(problem.message);
    return cart;
  };
  return {
    get: () => cart,
    async restore() {
      let id = null; try { id = localStorage.getItem(key); } catch {}
      if (!id) return null;
      try { cart = (await api('query($id:ID!){cart(id:$id){' + CART + '}}', { id })).cart; if (!cart) save(null); } catch { cart = null; }
      return cart;
    },
    add: variantId => cart
      ? mutate('cartLinesAdd', '$cartId:ID!,$lines:[CartLineInput!]!', 'cartId:$cartId,lines:$lines', { cartId: cart.id, lines: [{ merchandiseId: variantId, quantity: 1 }] })
      : mutate('cartCreate', '$input:CartInput', 'input:$input', { input: { lines: [{ merchandiseId: variantId, quantity: 1 }] } }),
    setQty: (lineId, quantity) => quantity > 0
      ? mutate('cartLinesUpdate', '$cartId:ID!,$lines:[CartLineUpdateInput!]!', 'cartId:$cartId,lines:$lines', { cartId: cart.id, lines: [{ id: lineId, quantity }] })
      : mutate('cartLinesRemove', '$cartId:ID!,$lineIds:[ID!]!', 'cartId:$cartId,lineIds:$lineIds', { cartId: cart.id, lineIds: [lineId] }),
  };
}
