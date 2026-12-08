type Product = {
  id: string;
  name: string;
  shop: string;
  category: string;
  price_pesewas: number;
  image_url: string;
  stock: number;
  note?: string;
  badge?: string;
};

type AuthUser = {
  id: string;
  email: string;
  user_metadata?: { display_name?: string };
  email_confirmed_at?: string | null;
};

type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: AuthUser;
};

type Shop = {
  id: string;
  name: string;
  slug: string;
  category: string;
  status: 'pending' | 'approved' | 'rejected';
};

type ProductWithShop = Omit<Product, 'shop'> & {
  description: string;
  shop_id: string;
  shop: { name: string; category: string; city: string; region: string };
};

type OrderItem = {
  id: string;
  product_name: string;
  quantity: number;
  vendor_due_pesewas: number;
  fulfillment_state: 'new' | 'preparing' | 'ready';
  payout_state: 'pending' | 'paid';
  shop?: { name: string };
  order?: {
    id: string;
    status: string;
    region: string;
    city: string;
    created_at: string;
  };
};

type ApiRequestOptions = {
  method?: string;
  body?: unknown;
  prefer?: string;
  authenticated?: boolean;
  fileType?: string;
};

const supabaseUrl = (import.meta.env.PUBLIC_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '');
const anonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;
const live = Boolean(supabaseUrl && anonKey);
const sessionKey = 'swift-delivery-session';
const cartKey = 'swift-delivery-cart';
const shopDraftKey = 'swift-delivery-shop-draft';
const fallbackImage = '/owner/swift-delivery/images/hero.svg';

const element = <T extends Element>(selector: string, root: ParentNode = document): T => {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`Swift Delivery page is missing ${selector}`);
  return found;
};

const productGrid = element<HTMLElement>('.product-grid');
const emptyState = element<HTMLElement>('.empty-state');
const backendNotice = element<HTMLElement>('.backend-notice');
const accountButton = element<HTMLButtonElement>('.account-button');
const authBackdrop = element<HTMLElement>('.auth-backdrop');
const authForm = element<HTMLFormElement>('.auth-form');
const authMessage = element<HTMLElement>('.auth-message');
const authSubmit = element<HTMLButtonElement>('.auth-submit');
const checkoutForm = element<HTMLFormElement>('.checkout-form');
const checkoutNote = element<HTMLElement>('.checkout-note');
const dashboard = element<HTMLElement>('.workspace-section');
const dashboardMessage = element<HTMLElement>('.dashboard-message');

let session: AuthSession | null = null;
let refreshInProgress: Promise<void> | null = null;
let authMode: 'signin' | 'signup' = 'signin';
let previousFocus: HTMLElement | null = null;
let activeCategory = 'Everything';
let catalog = new Map<string, Product>();
const cart = new Map<string, number>();

function formatPrice(amountPesewas: number): string {
  return `GH₵${(amountPesewas / 100).toFixed(2)}`;
}

function setMessage(target: HTMLElement, message: string, isError = false): void {
  target.textContent = message;
  target.classList.toggle('error', isError);
}

function readSession(): AuthSession | null {
  try {
    const stored = localStorage.getItem(sessionKey);
    if (!stored) return null;
    const value = JSON.parse(stored) as AuthSession;
    if (!value.access_token || !value.refresh_token || !value.user?.id) return null;
    return value;
  } catch {
    localStorage.removeItem(sessionKey);
    return null;
  }
}

function storeSession(value: AuthSession | null): void {
  session = value;
  if (value) localStorage.setItem(sessionKey, JSON.stringify(value));
  else localStorage.removeItem(sessionKey);
  updateAccountButton();
}

function parseSession(value: Record<string, unknown>): AuthSession | null {
  if (
    typeof value.access_token !== 'string' ||
    typeof value.refresh_token !== 'string' ||
    typeof value.expires_in !== 'number' ||
    typeof value.user !== 'object' ||
    value.user === null
  ) return null;
  const user = value.user as AuthUser;
  if (!user.id || !user.email) return null;
  return {
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + value.expires_in,
    user,
  };
}

async function responseBody(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    return typeof body === 'object' && body !== null ? body : {};
  } catch {
    throw new Error('The service returned an unreadable response.');
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = await responseBody(response);
  if (!response.ok) {
    const message = body.message ?? body.msg ?? body.error_description ?? body.error;
    throw new Error(typeof message === 'string' ? message : `Request failed (${response.status}).`);
  }
  return body as T;
}

async function refreshSession(): Promise<void> {
  if (!session || !supabaseUrl || !anonKey) return;
  if (refreshInProgress) return refreshInProgress;

  refreshInProgress = (async () => {
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: session!.refresh_token }),
    });
    const payload = await responseBody(response);
    if (!response.ok) {
      storeSession(null);
      throw new Error('Your sign-in expired. Sign in again to continue.');
    }
    const nextSession = parseSession(payload);
    if (!nextSession) throw new Error('Your sign-in could not be refreshed.');
    storeSession(nextSession);
  })();

  try {
    await refreshInProgress;
  } finally {
    refreshInProgress = null;
  }
}

async function accessToken(): Promise<string> {
  if (!session) {
    if (!anonKey) throw new Error('The marketplace is not configured yet.');
    return anonKey;
  }
  if (session.expires_at * 1000 < Date.now() + 60_000) await refreshSession();
  if (!session) throw new Error('Sign in again to continue.');
  return session.access_token;
}

async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  if (!supabaseUrl || !anonKey) throw new Error('The marketplace is not configured yet.');
  const token = options.authenticated === false ? anonKey : await accessToken();
  const headers: Record<string, string> = {
    apikey: anonKey,
    authorization: `Bearer ${token}`,
  };
  if (options.body !== undefined && !(options.body instanceof Blob)) {
    headers['content-type'] = 'application/json';
  }
  if (options.fileType) headers['content-type'] = options.fileType;
  if (options.prefer) headers.prefer = options.prefer;
  const response = await fetch(`${supabaseUrl}/${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body instanceof Blob
      ? options.body
      : options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
  });
  return readResponse<T>(response);
}

async function restRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  return apiRequest<T>(`rest/v1/${path}`, options);
}

async function functionRequest<T>(name: string, body: unknown): Promise<T> {
  return apiRequest<T>(`functions/v1/${name}`, { method: 'POST', body });
}

function updateAccountButton(): void {
  accountButton.textContent = session ? 'My corner' : 'Sign in';
  accountButton.setAttribute('aria-label', session ? 'Open your account' : 'Sign in');
}

async function restoreAuthRedirect(): Promise<void> {
  if (!supabaseUrl || !anonKey || !window.location.hash) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const expiresIn = Number(params.get('expires_in'));
  if (!accessToken || !refreshToken || !Number.isFinite(expiresIn)) return;

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, authorization: `Bearer ${accessToken}` },
  });
  const user = await readResponse<AuthUser>(response);
  if (!user.id || !user.email) throw new Error('Your email confirmation could not be completed.');
  storeSession({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    user,
  });
  window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`);
}

function staticProducts(): Product[] {
  return [...productGrid.querySelectorAll<HTMLElement>('.product-card')].map((card) => ({
    id: card.dataset.product ?? '',
    name: card.querySelector('h3')?.textContent ?? '',
    shop: card.dataset.shop ?? '',
    category: card.dataset.category ?? '',
    price_pesewas: Number(card.dataset.pricePesewas),
    image_url: card.dataset.image ?? fallbackImage,
    stock: 1000,
    note: card.dataset.note ?? '',
    badge: card.dataset.badge ?? '',
  })).filter((product) => product.id);
}

function normalizedCategory(category: string): string {
  const value = category.trim().toLowerCase();
  if (value.includes('flower') || value.includes('plant')) return 'Flowers';
  if (value.includes('home') || value.includes('handmade')) return 'Home';
  if (value.includes('produce')) return 'Produce';
  if (value.includes('pantry') || value.includes('food')) return 'Pantry';
  return category;
}

function createTextElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function buildProductCard(product: Product, index: number): HTMLElement {
  const card = document.createElement('article');
  card.className = 'product-card';
  card.dataset.product = product.id;
  card.dataset.category = normalizedCategory(product.category);
  card.dataset.name = `${product.name} ${product.shop}`.toLowerCase();
  card.dataset.pricePesewas = String(product.price_pesewas);
  card.dataset.image = product.image_url || fallbackImage;
  card.dataset.shop = product.shop;
  card.dataset.note = product.note ?? product.category;
  card.dataset.badge = product.badge ?? '';

  const imageWrap = document.createElement('div');
  imageWrap.className = `product-image-wrap tone-${normalizedCategory(product.category).toLowerCase()}`;
  const image = document.createElement('img');
  image.src = product.image_url || fallbackImage;
  image.alt = '';
  image.loading = 'lazy';
  imageWrap.append(image);
  if (product.badge) imageWrap.append(createTextElement('span', 'product-badge', product.badge));
  const addButton = document.createElement('button');
  addButton.className = 'quick-add';
  addButton.type = 'button';
  addButton.dataset.add = product.id;
  addButton.setAttribute('aria-label', `Add ${product.name} to your bag`);
  addButton.textContent = '+';
  imageWrap.append(addButton, createTextElement('span', 'image-index', String(index + 1).padStart(2, '0')));

  const info = document.createElement('div');
  info.className = 'product-info';
  const titleLine = document.createElement('div');
  titleLine.className = 'product-title-line';
  titleLine.append(
    createTextElement('h3', '', product.name),
    createTextElement('span', 'product-price', formatPrice(product.price_pesewas)),
  );
  const note = createTextElement('p', '', product.note ?? product.category);
  const byline = document.createElement('div');
  byline.className = 'shop-byline';
  byline.append(
    createTextElement('span', 'shop-avatar', product.shop.charAt(0).toUpperCase()),
    document.createTextNode(` ${product.shop}`),
  );
  info.append(titleLine, note, byline);
  card.append(imageWrap, info);
  return card;
}

function applyProductFilter(): void {
  const query = element<HTMLInputElement>('.search-input').value.trim().toLowerCase();
  const cards = [...productGrid.querySelectorAll<HTMLElement>('.product-card')];
  let visibleCount = 0;
  for (const card of cards) {
    const categoryMatches = activeCategory === 'Everything' || card.dataset.category === activeCategory;
    const queryMatches = (card.dataset.name ?? '').includes(query);
    const visible = categoryMatches && queryMatches;
    card.hidden = !visible;
    if (visible) visibleCount += 1;
  }
  emptyState.hidden = visibleCount > 0;
  const count = element<HTMLElement>('.product-count');
  const countText = document.createTextNode('SHOWING ');
  const countNumber = createTextElement('b', '', `${visibleCount} GOOD THING${visibleCount === 1 ? '' : 'S'}`);
  count.replaceChildren(countText, countNumber);
}

function renderCatalog(products: Product[]): void {
  catalog = new Map(products.map((product) => [product.id, product]));
  const empty = emptyState;
  const emptyTitle = empty.querySelector('strong');
  const emptyDescription = empty.querySelector('p');
  if (emptyTitle && emptyDescription) {
    emptyTitle.textContent = products.length ? 'No little treasures found.' : 'Your neighborhood market is getting ready.';
    emptyDescription.textContent = products.length
      ? 'Try another search or peek at everything nearby.'
      : 'Approved local shops and their products will appear here.';
  }
  productGrid.replaceChildren();
  for (const [index, product] of products.entries()) {
    productGrid.append(buildProductCard(product, index));
  }
  productGrid.append(empty);
  applyProductFilter();
}

async function loadCatalog(): Promise<void> {
  backendNotice.hidden = false;
  backendNotice.textContent = 'Connecting to the Ghana marketplace…';
  try {
    const query = new URLSearchParams({
      select: 'id,name,description,category,price_pesewas,image_url,stock,shop_id,shop:shops!inner(name,category,city,region)',
      is_available: 'eq.true',
      stock: 'gt.0',
      'shop.status': 'eq.approved',
      order: 'created_at.desc',
    });
    const rows = await restRequest<ProductWithShop[]>(
      `products?${query}`,
      { authenticated: false },
    );
    const products = rows.map((row) => ({
      id: row.id,
      name: row.name,
      shop: row.shop.name,
      category: normalizedCategory(row.category),
      price_pesewas: row.price_pesewas,
      image_url: row.image_url || fallbackImage,
      stock: row.stock,
      note: row.description || `${row.shop.city}, ${row.shop.region}`,
    }));
    renderCatalog(products);
    backendNotice.textContent =
      'Prices are in Ghana cedis. Swift Delivery retains 15% of each paid product subtotal; local delivery is quoted after checkout.';
    backendNotice.classList.remove('error');
  } catch (error) {
    renderCatalog([]);
    backendNotice.textContent = error instanceof Error
      ? `The live catalog could not be loaded: ${error.message}`
      : 'The live catalog could not be loaded. Please try again.';
    backendNotice.classList.add('error');
  }
}

function saveCart(): void {
  localStorage.setItem(cartKey, JSON.stringify([...cart.entries()]));
}

function restoreCart(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) ?? '[]') as [string, number][];
    for (const [id, quantity] of saved) {
      if (catalog.has(id) && Number.isInteger(quantity) && quantity > 0) {
        cart.set(id, Math.min(quantity, catalog.get(id)!.stock));
      }
    }
  } catch {
    localStorage.removeItem(cartKey);
  }
}

function itemCount(): number {
  return [...cart.values()].reduce((total, quantity) => total + quantity, 0);
}

function renderCart(): void {
  element<HTMLElement>('.cart-count').textContent = String(itemCount());
  element<HTMLElement>('.drawer-count').textContent = `(${itemCount()})`;
  const rows = element<HTMLElement>('.cart-items');
  rows.replaceChildren();
  let subtotalPesewas = 0;

  for (const [id, quantity] of cart) {
    const product = catalog.get(id);
    if (!product) continue;
    subtotalPesewas += product.price_pesewas * quantity;

    const row = document.createElement('div');
    row.className = 'cart-row';
    const image = document.createElement('img');
    image.src = product.image_url || fallbackImage;
    image.alt = '';
    const info = document.createElement('div');
    info.append(
      createTextElement('span', 'cart-item-name', product.name),
      createTextElement('span', 'cart-item-shop', product.shop),
    );
    const quantityControl = document.createElement('div');
    quantityControl.className = 'quantity-control';
    const decrease = createTextElement('button', '', '−');
    decrease.type = 'button';
    decrease.dataset.quantity = '-1';
    decrease.setAttribute('aria-label', `Remove one ${product.name}`);
    const quantityText = createTextElement('span', '', String(quantity));
    const increase = createTextElement('button', '', '+');
    increase.type = 'button';
    increase.dataset.quantity = '1';
    increase.setAttribute('aria-label', `Add one ${product.name}`);
    quantityControl.append(decrease, quantityText, increase);
    info.append(quantityControl);
    row.append(image, info, createTextElement('span', 'cart-item-price', formatPrice(product.price_pesewas * quantity)));
    rows.append(row);
  }

  element<HTMLElement>('.cart-subtotal').textContent = formatPrice(subtotalPesewas);
  element<HTMLElement>('.cart-empty').hidden = itemCount() > 0;
  element<HTMLElement>('.cart-footer').hidden = itemCount() === 0;
  checkoutForm.hidden = true;
  element<HTMLButtonElement>('.checkout-button').hidden = itemCount() === 0;
  checkoutNote.textContent = '';
  saveCart();
}

function setDrawerOpen(open: boolean): void {
  const drawer = element<HTMLElement>('.cart-drawer');
  const backdrop = element<HTMLElement>('.cart-backdrop');
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  element<HTMLButtonElement>('.cart-button').setAttribute('aria-expanded', String(open));
  backdrop.hidden = !open;
  document.body.classList.toggle('drawer-open', open);
  if (open) element<HTMLButtonElement>('.drawer-close').focus();
  else element<HTMLButtonElement>('.cart-button').focus();
}

function addToCart(productId: string, button?: HTMLButtonElement): void {
  const product = catalog.get(productId);
  if (!product || product.stock < 1) return;
  const quantity = cart.get(productId) ?? 0;
  if (quantity >= product.stock) {
    checkoutNote.textContent = 'That is all the available stock for now.';
    return;
  }
  cart.set(productId, quantity + 1);
  renderCart();
  if (button) {
    button.textContent = '✓';
    window.setTimeout(() => { button.textContent = '+'; }, 850);
  }
}

function setAuthMode(mode: 'signin' | 'signup'): void {
  authMode = mode;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-auth-mode]')) {
    const active = button.dataset.authMode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  const nameField = element<HTMLElement>('.auth-name-field');
  nameField.hidden = mode !== 'signup';
  element<HTMLInputElement>('[name="display_name"]').required = mode === 'signup';
  element<HTMLInputElement>('[name="password"]').autocomplete =
    mode === 'signup' ? 'new-password' : 'current-password';
  authSubmit.firstChild!.textContent = mode === 'signup' ? 'Create account ' : 'Sign in ';
  authMessage.textContent = '';
}

function openAuth(mode: 'signin' | 'signup' = 'signin'): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  authBackdrop.hidden = false;
  setAuthMode(mode);
  element<HTMLInputElement>('[name="email"]').focus();
}

function closeAuth(): void {
  authBackdrop.hidden = true;
  previousFocus?.focus();
}

function setDashboardMessage(message: string, isError = false): void {
  setMessage(dashboardMessage, message, isError);
}

function updateQueryAfterPayment(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('reference');
  url.searchParams.delete('trxref');
  window.history.replaceState({}, '', `${url.pathname}${url.hash}`);
}

async function verifyPaymentReturn(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const reference = params.get('reference') ?? params.get('trxref');
  if (!reference) return;
  if (!live) {
    setDashboardMessage('This payment return cannot be verified until the marketplace backend is configured.', true);
    return;
  }
  if (!session) {
    openAuth('signin');
    setMessage(authMessage, 'Sign in with the account used for checkout to verify your payment.');
    return;
  }

  dashboard.hidden = false;
  setDashboardMessage('Checking your payment with Paystack…');
  try {
    const result = await functionRequest<{ status: string; order_id: string }>('verify-payment', { reference });
    if (result.status === 'paid' || result.status === 'completed') {
      cart.clear();
      saveCart();
      renderCart();
      setDashboardMessage('Payment confirmed. Your order is with our local team; we will contact you about the delivery fee.');
      await renderDashboard();
    } else if (result.status === 'refunded' || result.status === 'refund_pending') {
      setDashboardMessage(
        result.status === 'refunded'
          ? 'This payment arrived after the stock reservation expired and has been refunded.'
          : 'This payment arrived after its stock reservation expired. It is being reviewed for refund.',
        result.status === 'refund_pending',
      );
    } else if (result.status === 'payment_failed') {
      setDashboardMessage('The payment did not go through. Your bag is still here if you would like to try again.', true);
    } else {
      setDashboardMessage('Paystack has not confirmed this payment yet. You can refresh this page to check again.');
    }
    updateQueryAfterPayment();
  } catch (error) {
    setDashboardMessage(error instanceof Error ? error.message : 'Payment verification failed.', true);
  }
}

function getShopDraft(): Record<string, string> | null {
  try {
    const draft = localStorage.getItem(shopDraftKey);
    return draft ? JSON.parse(draft) as Record<string, string> : null;
  } catch {
    localStorage.removeItem(shopDraftKey);
    return null;
  }
}

function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
}

async function submitVendorApplication(draft: Record<string, string>): Promise<void> {
  if (!session) throw new Error('Sign in to submit your shop application.');
  const existing = await restRequest<Shop[]>(
    `shops?owner_id=eq.${encodeURIComponent(session.user.id)}&select=id,name,status&limit=1`,
  );
  if (existing.length) {
    localStorage.removeItem(shopDraftKey);
    setMessage(element<HTMLElement>('.form-message'), 'A shop application already exists for this account.');
    await renderDashboard();
    return;
  }

  await restRequest<Shop[]>('shops', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      owner_id: session.user.id,
      name: draft.shopName,
      slug: `${slugify(draft.shopName)}-${crypto.randomUUID().slice(0, 6)}`,
      category: draft.category,
      description: draft.description,
      phone: draft.phone,
      region: draft.region,
      city: draft.city,
    },
  });
  localStorage.removeItem(shopDraftKey);
  setMessage(element<HTMLElement>('.form-message'), 'Your shop application is in. Our team will review it before your products go live.');
  element<HTMLFormElement>('.vendor-form').reset();
  await renderDashboard();
}

function createManagedRow(title: string, detail: string): { row: HTMLDivElement; copy: HTMLDivElement; controls: HTMLDivElement } {
  const row = document.createElement('div');
  row.className = 'managed-row';
  const copy = document.createElement('div');
  copy.append(createTextElement('strong', '', title), createTextElement('small', '', detail));
  const controls = document.createElement('div');
  controls.className = 'admin-controls';
  row.append(copy, controls);
  return { row, copy, controls };
}

async function renderCustomerOrders(): Promise<void> {
  const list = element<HTMLElement>('.customer-order-list');
  const orders = await restRequest<{
    id: string;
    status: string;
    subtotal_pesewas: number;
    region: string;
    city: string;
    delivery_state: string;
    delivery_fee_pesewas: number | null;
    created_at: string;
  }[]>(
    `orders?select=id,status,subtotal_pesewas,region,city,delivery_state,delivery_fee_pesewas,created_at&customer_id=eq.${encodeURIComponent(session!.user.id)}&order=created_at.desc&limit=15`,
  );
  list.replaceChildren();
  if (!orders.length) {
    list.append(createTextElement('p', 'managed-empty', 'Your first neighborhood order will show up here.'));
    return;
  }
  for (const order of orders) {
    const delivery = order.delivery_fee_pesewas === null
      ? 'Delivery fee to be quoted'
      : `Delivery ${formatPrice(order.delivery_fee_pesewas)}`;
    const row = createManagedRow(
      `${formatPrice(order.subtotal_pesewas)} · ${order.status.replaceAll('_', ' ')}`,
      `${order.city}, ${order.region} · ${delivery} · ${new Date(order.created_at).toLocaleDateString('en-GH')}`,
    );
    list.append(row.row);
  }
}

async function renderVendorDashboard(shop: Shop): Promise<void> {
  const section = element<HTMLElement>('.vendor-dashboard');
  section.hidden = false;
  element<HTMLElement>('.vendor-shop-name').textContent = shop.name;
  element<HTMLElement>('.vendor-status').textContent = shop.status;
  element<HTMLElement>('.vendor-pending-note').hidden = shop.status !== 'pending';
  element<HTMLFormElement>('.product-form').hidden = shop.status !== 'approved';

  const products = await restRequest<Product[]>(
    `products?shop_id=eq.${encodeURIComponent(shop.id)}&select=id,name,category,price_pesewas,stock,is_available&order=created_at.desc`,
  );
  const productList = element<HTMLElement>('.vendor-product-list');
  productList.replaceChildren();
  if (!products.length) {
    productList.append(createTextElement('p', 'managed-empty', 'Your products will appear here after you add them.'));
  }
  for (const product of products) {
    const row = createManagedRow(
      product.name,
      `${formatPrice(product.price_pesewas)} · ${product.category}`,
    );
    const stock = document.createElement('input');
    stock.type = 'number';
    stock.min = '0';
    stock.step = '1';
    stock.value = String(product.stock);
    stock.setAttribute('aria-label', `Available stock for ${product.name}`);
    const save = createTextElement('button', '', 'Update stock');
    save.type = 'button';
    save.addEventListener('click', async () => {
      const quantity = Number(stock.value);
      if (!Number.isInteger(quantity) || quantity < 0) {
        setDashboardMessage('Enter a non-negative whole-number stock count.', true);
        return;
      }
      try {
        await restRequest<unknown>(`products?id=eq.${encodeURIComponent(product.id)}`, {
          method: 'PATCH',
          body: { stock: quantity },
          prefer: 'return=minimal',
        });
        setDashboardMessage(`${product.name} stock updated.`);
        await renderVendorDashboard(shop);
      } catch (error) {
        setDashboardMessage(error instanceof Error ? error.message : 'Stock update failed.', true);
      }
    });
    row.controls.append(stock, save);
    productList.append(row.row);
  }

  const items = await restRequest<OrderItem[]>(
    `order_items?select=id,product_name,quantity,fulfillment_state,vendor_due_pesewas,payout_state,order:orders!inner(id,status,region,city,created_at)&shop_id=eq.${encodeURIComponent(shop.id)}&order=created_at.desc&limit=50`,
  );
  const orderList = element<HTMLElement>('.vendor-order-list');
  orderList.replaceChildren();
  const paidItems = items.filter((item) => item.order?.status === 'paid' || item.order?.status === 'completed');
  if (!paidItems.length) {
    orderList.append(createTextElement('p', 'managed-empty', 'Paid shop orders will appear here.'));
  }
  for (const item of paidItems) {
    const row = createManagedRow(
      `${item.quantity} × ${item.product_name}`,
      `${item.order?.city}, ${item.order?.region} · your share ${formatPrice(item.vendor_due_pesewas)} · payout ${item.payout_state}`,
    );
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Fulfillment status for ${item.product_name}`);
    for (const value of ['new', 'preparing', 'ready']) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value === 'new' ? 'New' : value === 'preparing' ? 'Preparing' : 'Ready';
      option.selected = item.fulfillment_state === value;
      select.append(option);
    }
    select.addEventListener('change', async () => {
      try {
        await restRequest<unknown>(`order_items?id=eq.${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          body: { fulfillment_state: select.value },
          prefer: 'return=minimal',
        });
        setDashboardMessage('Shop order updated.');
      } catch (error) {
        setDashboardMessage(error instanceof Error ? error.message : 'Order update failed.', true);
      }
    });
    row.controls.append(select);
    orderList.append(row.row);
  }
}

async function renderAdminDashboard(): Promise<void> {
  const section = element<HTMLElement>('.admin-dashboard');
  section.hidden = false;
  const shops = await restRequest<{
    id: string; name: string; category: string; region: string; city: string; phone: string;
  }[]>('shops?status=eq.pending&select=id,name,category,region,city,phone&order=created_at.asc');
  const shopList = element<HTMLElement>('.admin-shop-list');
  shopList.replaceChildren();
  if (!shops.length) shopList.append(createTextElement('p', 'managed-empty', 'No new shop applications.'));
  for (const shop of shops) {
    const row = createManagedRow(shop.name, `${shop.category} · ${shop.city}, ${shop.region} · ${shop.phone}`);
    for (const status of ['approved', 'rejected'] as const) {
      const button = createTextElement('button', '', status === 'approved' ? 'Approve' : 'Decline');
      button.type = 'button';
      button.addEventListener('click', async () => {
        try {
          await restRequest<unknown>('rpc/admin_review_shop', {
            method: 'POST',
            body: { p_shop_id: shop.id, p_status: status },
          });
          setDashboardMessage(`${shop.name} ${status}.`);
          await renderAdminDashboard();
        } catch (error) {
          setDashboardMessage(error instanceof Error ? error.message : 'Shop review failed.', true);
        }
      });
      row.controls.append(button);
    }
    shopList.append(row.row);
  }

  const orderQuery = new URLSearchParams({
    select: 'id,status,customer_name,phone,region,city,delivery_address,subtotal_pesewas,commission_pesewas,delivery_fee_pesewas,delivery_state,dispatch_note,created_at,items:order_items(id,product_name,quantity,vendor_due_pesewas,payout_state,shop:shops(name))',
    status: 'in.(paid,completed)',
    order: 'created_at.desc',
    limit: '50',
  });
  const orders = await restRequest<{
    id: string; status: string; customer_name: string; phone: string; region: string; city: string;
    delivery_address: string; subtotal_pesewas: number; commission_pesewas: number;
    delivery_fee_pesewas: number | null; delivery_state: string; dispatch_note: string;
    items: OrderItem[];
  }[]>(`orders?${orderQuery}`);
  const orderList = element<HTMLElement>('.admin-order-list');
  orderList.replaceChildren();
  if (!orders.length) orderList.append(createTextElement('p', 'managed-empty', 'Paid orders will appear here.'));
  for (const order of orders) {
    const card = document.createElement('article');
    card.className = 'admin-order-card';
    card.append(
      createTextElement('h5', '', `${order.customer_name} · ${formatPrice(order.subtotal_pesewas)}`),
      createTextElement('p', '', `${order.phone} · ${order.city}, ${order.region} · ${order.delivery_address}`),
      createTextElement('p', 'admin-order-meta', `Order ${order.id.slice(0, 8)} · 15% commission ${formatPrice(order.commission_pesewas)} · delivery ${order.delivery_state.replaceAll('_', ' ')}`),
    );
    const itemList = document.createElement('div');
    itemList.className = 'admin-order-items';
    for (const item of order.items ?? []) {
      const line = createManagedRow(
        `${item.quantity} × ${item.product_name} · ${item.shop?.name ?? 'Local shop'}`,
        `Vendor payout ${formatPrice(item.vendor_due_pesewas)} · ${item.payout_state}`,
      );
      if (item.payout_state === 'pending') {
        const reference = document.createElement('input');
        reference.placeholder = 'Transfer reference';
        reference.setAttribute('aria-label', `Transfer reference for ${item.shop?.name ?? item.product_name}`);
        const markPaid = createTextElement('button', '', 'Record payout');
        markPaid.type = 'button';
        markPaid.addEventListener('click', async () => {
          if (reference.value.trim().length < 3) {
            setDashboardMessage('Enter the manual transfer reference to record this payout.', true);
            return;
          }
          try {
            await restRequest<unknown>('rpc/admin_record_vendor_payout', {
              method: 'POST',
              body: {
                p_order_item_id: item.id,
                p_payout_state: 'paid',
                p_payout_reference: reference.value.trim(),
              },
            });
            setDashboardMessage('Vendor payout recorded.');
            await renderAdminDashboard();
          } catch (error) {
            setDashboardMessage(error instanceof Error ? error.message : 'Payout update failed.', true);
          }
        });
        line.controls.append(reference, markPaid);
      }
      itemList.append(line.row);
    }
    card.append(itemList);

    const controls = document.createElement('form');
    controls.className = 'admin-delivery-form';
    const deliveryState = document.createElement('select');
    deliveryState.setAttribute('aria-label', 'Delivery status');
    for (const state of ['awaiting_quote', 'quoted', 'dispatched', 'delivered']) {
      const option = document.createElement('option');
      option.value = state;
      option.textContent = state.replaceAll('_', ' ');
      option.selected = order.delivery_state === state;
      deliveryState.append(option);
    }
    const fee = document.createElement('input');
    fee.type = 'number';
    fee.min = '0';
    fee.step = '0.01';
    fee.placeholder = 'Delivery fee (GHS)';
    fee.value = order.delivery_fee_pesewas === null ? '' : (order.delivery_fee_pesewas / 100).toFixed(2);
    const note = document.createElement('input');
    note.value = order.dispatch_note;
    note.placeholder = 'Courier or dispatch note';
    const saveDelivery = createTextElement('button', '', 'Save delivery update');
    saveDelivery.type = 'submit';
    controls.append(deliveryState, fee, note, saveDelivery);
    controls.addEventListener('submit', async (event) => {
      event.preventDefault();
      const feePesewas = fee.value === '' ? null : Math.round(Number(fee.value) * 100);
      if (deliveryState.value === 'quoted' && feePesewas === null) {
        setDashboardMessage('Enter a delivery fee before marking a quote ready.', true);
        return;
      }
      try {
        await restRequest<unknown>('rpc/admin_update_delivery', {
          method: 'POST',
          body: {
            p_order_id: order.id,
            p_delivery_state: deliveryState.value,
            p_delivery_fee_pesewas: feePesewas,
            p_dispatch_note: note.value,
          },
        });
        if (deliveryState.value === 'delivered' && order.status === 'paid') {
          await restRequest<unknown>('rpc/admin_complete_order', {
            method: 'POST',
            body: { p_order_id: order.id },
          });
        }
        setDashboardMessage('Delivery update saved.');
        await renderAdminDashboard();
      } catch (error) {
        setDashboardMessage(error instanceof Error ? error.message : 'Delivery update failed.', true);
      }
    });
    card.append(controls);
    orderList.append(card);
  }

  const refunds = await restRequest<{
    payment_reference: string; customer_name: string; refund_amount_pesewas: number; region: string; city: string;
  }[]>('orders?status=eq.refund_pending&select=payment_reference,customer_name,refund_amount_pesewas,region,city&order=created_at.asc');
  const refundList = element<HTMLElement>('.admin-refund-list');
  refundList.replaceChildren();
  if (!refunds.length) refundList.append(createTextElement('p', 'managed-empty', 'No late payments need a refund review.'));
  for (const refund of refunds) {
    const row = createManagedRow(
      `${refund.customer_name} · ${formatPrice(refund.refund_amount_pesewas)}`,
      `Reference ${refund.payment_reference} · ${refund.city}, ${refund.region}`,
    );
    const reference = document.createElement('input');
    reference.placeholder = 'Refund reference';
    const confirm = createTextElement('button', '', 'Record refund');
    confirm.type = 'button';
    confirm.addEventListener('click', async () => {
      if (reference.value.trim().length < 3) {
        setDashboardMessage('Enter the Paystack refund reference.', true);
        return;
      }
      try {
        await restRequest<unknown>('rpc/admin_confirm_refund', {
          method: 'POST',
          body: {
            p_payment_reference: refund.payment_reference,
            p_refund_reference: reference.value.trim(),
          },
        });
        setDashboardMessage('Refund recorded.');
        await renderAdminDashboard();
      } catch (error) {
        setDashboardMessage(error instanceof Error ? error.message : 'Refund update failed.', true);
      }
    });
    row.controls.append(reference, confirm);
    refundList.append(row.row);
  }
}

async function renderDashboard(): Promise<void> {
  if (!session) {
    dashboard.hidden = true;
    return;
  }
  dashboard.hidden = false;
  try {
    const profileRows = await restRequest<{ display_name: string; role: string }[]>(
      `profiles?id=eq.${encodeURIComponent(session.user.id)}&select=display_name,role&limit=1`,
    );
    const profile = profileRows[0];
    const displayName = profile?.display_name || session.user.email.split('@')[0];
    element<HTMLElement>('.dashboard-name').textContent = displayName;
    element<HTMLElement>('.customer-orders').hidden = false;
    element<HTMLElement>('.vendor-dashboard').hidden = true;
    element<HTMLElement>('.admin-dashboard').hidden = true;
    await renderCustomerOrders();

    const shops = await restRequest<Shop[]>(
      `shops?owner_id=eq.${encodeURIComponent(session.user.id)}&select=id,name,slug,category,status&order=created_at.asc&limit=1`,
    );
    if (shops[0]) await renderVendorDashboard(shops[0]);
    if (profile?.role === 'admin') await renderAdminDashboard();

    const draft = getShopDraft();
    if (draft && !shops.length) await submitVendorApplication(draft);
  } catch (error) {
    setDashboardMessage(error instanceof Error ? error.message : 'Your account could not be loaded.', true);
  }
}

async function authenticate(email: string, password: string, displayName: string): Promise<void> {
  if (!supabaseUrl || !anonKey) throw new Error('The marketplace is not configured yet.');
  if (authMode === 'signup') {
    const signupUrl = new URL(`${supabaseUrl}/auth/v1/signup`);
    signupUrl.searchParams.set('redirect_to', `${window.location.origin}${window.location.pathname}`);
    const response = await fetch(signupUrl, {
      method: 'POST',
      headers: { apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, data: { display_name: displayName } }),
    });
    const payload = await responseBody(response);
    if (!response.ok) {
      const message = payload.msg ?? payload.message ?? payload.error_description;
      throw new Error(typeof message === 'string' ? message : 'Account creation failed.');
    }
    const newSession = parseSession(payload);
    if (!newSession) {
      setMessage(authMessage, 'Check your email to confirm your account, then sign in here.');
      return;
    }
    storeSession(newSession);
  } else {
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const payload = await responseBody(response);
    if (!response.ok) {
      const message = payload.msg ?? payload.message ?? payload.error_description;
      throw new Error(typeof message === 'string' ? message : 'Sign-in failed.');
    }
    const newSession = parseSession(payload);
    if (!newSession) throw new Error('Sign-in did not return a valid session.');
    storeSession(newSession);
  }

  if (!session) return;
  closeAuth();
  await renderDashboard();
  const draft = getShopDraft();
  if (draft) await submitVendorApplication(draft);
  await verifyPaymentReturn();
}

async function signOut(): Promise<void> {
  if (session && supabaseUrl && anonKey) {
    try {
      await fetch(`${supabaseUrl}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${session.access_token}`,
        },
      });
    } catch (error) {
      setDashboardMessage('Signed out on this device. The service could not confirm the remote sign-out.', true);
      console.error('Remote sign-out failed', error);
    } finally {
      storeSession(null);
      dashboard.hidden = true;
    }
  }
}

function installEventHandlers(): void {
  accountButton.addEventListener('click', () => {
    if (session) {
      dashboard.hidden = !dashboard.hidden;
      if (!dashboard.hidden) void renderDashboard();
    } else if (live) {
      openAuth('signin');
    } else {
      backendNotice.hidden = false;
      backendNotice.textContent = 'Customer and shop accounts become available once the Supabase backend is configured.';
      backendNotice.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-auth-mode]')) {
    button.addEventListener('click', () => setAuthMode(button.dataset.authMode === 'signup' ? 'signup' : 'signin'));
  }
  element<HTMLButtonElement>('.auth-close').addEventListener('click', closeAuth);
  authBackdrop.addEventListener('click', (event) => {
    if (event.target === authBackdrop) closeAuth();
  });
  authForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    authSubmit.disabled = true;
    setMessage(authMessage, authMode === 'signup' ? 'Creating your account…' : 'Signing you in…');
    try {
      const formData = new FormData(authForm);
      await authenticate(
        String(formData.get('email') ?? '').trim(),
        String(formData.get('password') ?? ''),
        String(formData.get('display_name') ?? '').trim(),
      );
    } catch (error) {
      setMessage(authMessage, error instanceof Error ? error.message : 'Sign-in failed.', true);
    } finally {
      authSubmit.disabled = false;
    }
  });
  element<HTMLButtonElement>('.sign-out-button').addEventListener('click', () => { void signOut(); });

  element<HTMLButtonElement>('.cart-button').addEventListener('click', () => setDrawerOpen(true));
  element<HTMLButtonElement>('.drawer-close').addEventListener('click', () => setDrawerOpen(false));
  element<HTMLButtonElement>('.continue-shopping').addEventListener('click', () => setDrawerOpen(false));
  element<HTMLElement>('.cart-backdrop').addEventListener('click', () => setDrawerOpen(false));
  productGrid.addEventListener('click', (event) => {
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('[data-add]') : null;
    if (target) addToCart(target.dataset.add ?? '', target);
  });
  element<HTMLElement>('.cart-items').addEventListener('click', (event) => {
    const button = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('[data-quantity]') : null;
    if (!button) return;
    const row = button.closest('.cart-row');
    const name = row?.querySelector('.cart-item-name')?.textContent;
    const product = [...cart.keys()].map((id) => catalog.get(id)).find((item) => item?.name === name);
    if (!product) return;
    const nextQuantity = (cart.get(product.id) ?? 0) + Number(button.dataset.quantity);
    if (nextQuantity < 1) cart.delete(product.id);
    else if (nextQuantity <= product.stock) cart.set(product.id, nextQuantity);
    else checkoutNote.textContent = 'That is all the available stock for now.';
    renderCart();
  });

  element<HTMLButtonElement>('.checkout-button').addEventListener('click', () => {
    if (!live) {
      setMessage(checkoutNote, 'This preview bag is not connected to real checkout yet.', true);
      return;
    }
    if (!session) {
      setMessage(checkoutNote, 'Sign in or create an account to check out.');
      openAuth('signin');
      return;
    }
    checkoutForm.hidden = false;
    element<HTMLButtonElement>('.checkout-button').hidden = true;
    element<HTMLInputElement>('[name="customer_name"]', checkoutForm).focus();
  });
  checkoutForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!live || !session) {
      setMessage(checkoutNote, 'Sign in to continue to secure Paystack checkout.', true);
      return;
    }
    const submit = element<HTMLButtonElement>('.pay-now-button');
    submit.disabled = true;
    setMessage(checkoutNote, 'Preparing your secure payment…');
    try {
      const formData = new FormData(checkoutForm);
      const result = await functionRequest<{ authorization_url: string }>('initialize-payment', {
        items: [...cart].map(([product_id, quantity]) => ({ product_id, quantity })),
        customer_name: String(formData.get('customer_name') ?? '').trim(),
        phone: String(formData.get('phone') ?? '').trim(),
        region: String(formData.get('region') ?? ''),
        city: String(formData.get('city') ?? '').trim(),
        neighborhood: String(formData.get('neighborhood') ?? '').trim(),
        delivery_address: String(formData.get('delivery_address') ?? '').trim(),
        delivery_instructions: String(formData.get('delivery_instructions') ?? '').trim(),
      });
      if (!result.authorization_url.startsWith('https://checkout.paystack.com/')) {
        throw new Error('Paystack returned an unexpected checkout link.');
      }
      window.location.assign(result.authorization_url);
    } catch (error) {
      setMessage(checkoutNote, error instanceof Error ? error.message : 'Checkout could not be started.', true);
      submit.disabled = false;
    }
  });

  element<HTMLFormElement>('.vendor-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!live) {
      setMessage(element<HTMLElement>('.form-message'), 'Shop applications will be available when the backend is configured.', true);
      return;
    }
    const form = element<HTMLFormElement>('.vendor-form');
    const data = new FormData(form);
    const draft = Object.fromEntries(
      ['shopName', 'category', 'region', 'city', 'phone', 'description'].map((key) => [
        key,
        String(data.get(key) ?? '').trim(),
      ]),
    );
    localStorage.setItem(shopDraftKey, JSON.stringify(draft));
    if (!session) {
      setMessage(element<HTMLElement>('.form-message'), 'Create an account to send your shop application. Your details are saved in this browser.');
      openAuth('signup');
      return;
    }
    try {
      await submitVendorApplication(draft);
    } catch (error) {
      setMessage(element<HTMLElement>('.form-message'), error instanceof Error ? error.message : 'Shop application failed.', true);
    }
  });

  function validateProductForm(name: string, price: number, stock: number, image: FormDataEntryValue | null): string | null {
    if (!name || !Number.isFinite(price) || price <= 0 || !Number.isInteger(stock) || stock < 0) {
      return 'Add a name, a price above zero and a whole-number stock count.';
    }
    if (image instanceof File && image.size > 5 * 1024 * 1024) {
      return 'Product photos must be 5 MB or smaller.';
    }
    return null;
  }

  async function getApprovedShop(): Promise<Shop> {
    const shops = await restRequest<Shop[]>(
      `shops?owner_id=eq.${encodeURIComponent(session!.user.id)}&select=id,name,slug,category,status&limit=1`,
    );
    const shop = shops[0];
    if (!shop || shop.status !== 'approved') throw new Error('Your shop must be approved before adding products.');
    return shop;
  }

  async function removeUploadedProductImage(path: string): Promise<void> {
    if (!path || !supabaseUrl || !session || !anonKey) return;
    try {
      await apiRequest(
        `storage/v1/object/swift-products/${path.split('/').map(encodeURIComponent).join('/')}`,
        { method: 'DELETE' },
      );
    } catch (cleanupError) {
      console.error('Unable to remove unused product photo', cleanupError);
    }
  }

  async function uploadProductImage(image: FormDataEntryValue | null): Promise<{ path: string; url: string }> {
    if (!(image instanceof File) || image.size === 0) return { path: '', url: fallbackImage };
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) {
      throw new Error('Choose a JPEG, PNG or WebP product photo.');
    }
    const extension = image.type === 'image/jpeg' ? 'jpg' : image.type.split('/')[1];
    const path = `${session!.user.id}/${crypto.randomUUID()}.${extension}`;
    try {
      await apiRequest(
        `storage/v1/object/swift-products/${path.split('/').map(encodeURIComponent).join('/')}`,
        { method: 'POST', body: image, fileType: image.type },
      );
    } catch (error) {
      await removeUploadedProductImage(path);
      throw error;
    }
    return {
      path,
      url: `${supabaseUrl}/storage/v1/object/public/swift-products/${path.split('/').map(encodeURIComponent).join('/')}`,
    };
  }

  async function saveProduct(
    form: HTMLFormElement,
    data: FormData,
    shop: Shop,
    name: string,
    price: number,
    stock: number,
    imageUrl: string,
    shopName: string | null,
    message: HTMLElement,
  ): Promise<void> {
    await restRequest('products', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        shop_id: shop.id,
        name,
        description: String(data.get('description') ?? '').trim(),
        category: String(data.get('category') ?? ''),
        price_pesewas: Math.round(price * 100),
        image_url: imageUrl,
        stock,
        is_available: stock > 0,
      },
    });
    form.reset();
    setMessage(message, `${name} is listed in ${shopName}.`);
    await renderDashboard();
    await loadCatalog();
  }

  element<HTMLFormElement>('.product-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = element<HTMLFormElement>('.product-form');
    const message = element<HTMLElement>('.product-form-message');
    const submit = element<HTMLButtonElement>('button[type="submit"]', form);
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    const price = Number(data.get('price'));
    const stock = Number(data.get('stock'));
    const image = data.get('image');
    const shopName = element<HTMLElement>('.vendor-shop-name').textContent;
    const validationError = validateProductForm(name, price, stock, image);
    if (validationError) {
      setMessage(message, validationError, true);
      return;
    }
    submit.disabled = true;
    setMessage(message, 'Adding your product…');
    let uploadedPath = '';
    try {
      const shop = await getApprovedShop();
      const uploadedImage = await uploadProductImage(image);
      uploadedPath = uploadedImage.path;
      await saveProduct(form, data, shop, name, price, stock, uploadedImage.url, shopName, message);
    } catch (error) {
      await removeUploadedProductImage(uploadedPath);
      setMessage(message, error instanceof Error ? error.message : 'Product could not be added.', true);
    } finally {
      submit.disabled = false;
    }
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>('.category-button')) {
    button.addEventListener('click', () => {
      activeCategory = button.dataset.category ?? 'Everything';
      for (const category of document.querySelectorAll<HTMLButtonElement>('.category-button')) {
        const active = category === button;
        category.classList.toggle('active', active);
        category.setAttribute('aria-pressed', String(active));
      }
      applyProductFilter();
    });
  }
  element<HTMLInputElement>('.search-input').addEventListener('input', applyProductFilter);
  element<HTMLButtonElement>('.reset-filters').addEventListener('click', () => {
    element<HTMLInputElement>('.search-input').value = '';
    activeCategory = 'Everything';
    for (const [index, button] of [...document.querySelectorAll<HTMLButtonElement>('.category-button')].entries()) {
      const active = index === 0;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    applyProductFilter();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!authBackdrop.hidden) closeAuth();
      else if (element<HTMLElement>('.cart-drawer').classList.contains('open')) setDrawerOpen(false);
    }
    if (event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement).tagName)) {
      event.preventDefault();
      element<HTMLInputElement>('.search-input').focus();
    }
    if (event.key === 'Tab' && !authBackdrop.hidden) {
      const focusable = [...authBackdrop.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
      if (!focusable.length) return;
      if (event.shiftKey && document.activeElement === focusable[0]) {
        event.preventDefault();
        focusable.at(-1)?.focus();
      } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
        event.preventDefault();
        focusable[0].focus();
      }
    }
  });
}

async function boot(): Promise<void> {
  session = readSession();
  updateAccountButton();
  if (live) {
    try {
      await restoreAuthRedirect();
    } catch (error) {
      setDashboardMessage(error instanceof Error ? error.message : 'Account confirmation failed.', true);
    }
  }
  installEventHandlers();
  if (!live) {
    catalog = new Map(staticProducts().map((product) => [product.id, product]));
    backendNotice.hidden = false;
    backendNotice.textContent =
      'Storefront preview only: sample products are not real listings. Accounts, live inventory and Paystack checkout activate after backend setup.';
    backendNotice.classList.add('preview-note');
    restoreCart();
    renderCart();
    return;
  }

  await loadCatalog();
  restoreCart();
  renderCart();
  if (session) await renderDashboard();
  await verifyPaymentReturn();
}

void boot();
