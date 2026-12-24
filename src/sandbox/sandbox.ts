// Ensure companion is loaded even when running standalone via `npm run dev:sandbox`
import { getSandboxCompanionBridge } from '../content/index';

interface Product {
  id: string;
  name: string;
  price: string;
  priceNum: number;
  category: 'audio' | 'keyboard' | 'ergonomic';
  categoryLabel: string;
  inStock: boolean;
}

const PRODUCTS: Product[] = [
  {
    id: 'p1',
    name: 'Wireless Noise-Canceling Headphones',
    price: '$129',
    priceNum: 129,
    category: 'audio',
    categoryLabel: 'Audio',
    inStock: true,
  },
  {
    id: 'p2',
    name: 'Ergonomic Mechanical Keyboard',
    price: '$95',
    priceNum: 95,
    category: 'keyboard',
    categoryLabel: 'Keyboards',
    inStock: true,
  },
  {
    id: 'p3',
    name: 'Adjustable Laptop Stand',
    price: '$42',
    priceNum: 42,
    category: 'ergonomic',
    categoryLabel: 'Ergonomics',
    inStock: true,
  },
  {
    id: 'p4',
    name: 'Smart Eye-Care Desk Lamp',
    price: '$54',
    priceNum: 54,
    category: 'ergonomic',
    categoryLabel: 'Ergonomics',
    inStock: false,
  },
  {
    id: 'p5',
    name: 'Hands-Free USB-C Conference Speaker',
    price: '$78',
    priceNum: 78,
    category: 'audio',
    categoryLabel: 'Audio',
    inStock: true,
  },
];

const productListEl = document.getElementById('product-list') as HTMLDivElement;
const activityLogEl = document.getElementById('activity-log') as HTMLDivElement;
const cartCountEl = document.getElementById('cart-count') as HTMLSpanElement;
const searchForm = document.getElementById('search-form') as HTMLFormElement;
const searchInput = document.getElementById('search-input') as HTMLInputElement;
const filterCategory = document.getElementById('filter-category') as HTMLSelectElement;
const filterSort = document.getElementById('filter-sort') as HTMLSelectElement;
const filterInStock = document.getElementById('filter-instock') as HTMLInputElement;
const btnResetFilters = document.getElementById('btn-reset-filters') as HTMLButtonElement;
const checkoutForm = document.getElementById('checkout-form') as HTMLFormElement;

let cartCount = 1;

function log(msg: string): void {
  activityLogEl.textContent = `Status: ${msg}`;
}

function normalizeText(str: string): string {
  return str
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const SANDBOX_SEARCH_ALIASES: ReadonlyArray<[string, string[]]> = [
  ['tai nghe', ['headphones', 'audio']],
  ['ban phim', ['keyboard', 'keyboards']],
  ['cong thai hoc', ['ergonomic', 'ergonomics']],
  ['khong day', ['wireless']],
  ['chong on', ['noise-canceling']],
  ['gia do', ['stand', 'laptop']],
  ['den ban hoc', ['lamp', 'desk']],
  ['den ban', ['lamp', 'desk']],
  ['den', ['lamp']],
  ['loa', ['speaker', 'audio']],
  ['co', ['mechanical']],
];

function expandSandboxSearchTerms(normalizedQuery: string): string[] {
  let expanded = normalizedQuery;
  for (const [viPhrase, enTerms] of SANDBOX_SEARCH_ALIASES) {
    if (expanded.includes(viPhrase)) {
      expanded = expanded.replace(viPhrase, enTerms.join(' '));
    }
  }
  return expanded.split(/\s+/).filter(Boolean);
}

function renderProducts(filter = searchInput.value): void {
  const q = normalizeText(filter.trim());
  const cat = filterCategory?.value || 'all';
  const sort = filterSort?.value || 'featured';
  const inStockOnly = Boolean(filterInStock?.checked);

  let filtered = PRODUCTS.filter((p) => {
    if (q) {
      const nameNorm = normalizeText(p.name);
      const catNorm = normalizeText(p.categoryLabel);
      const tokens = expandSandboxSearchTerms(q);
      const matchesAll = tokens.every((tok) => nameNorm.includes(tok) || catNorm.includes(tok));
      if (!matchesAll) return false;
    }
    if (cat !== 'all' && p.category !== cat) return false;
    if (inStockOnly && !p.inStock) return false;
    return true;
  });

  if (sort === 'price_asc') {
    filtered = [...filtered].sort((a, b) => a.priceNum - b.priceNum);
  } else if (sort === 'price_desc') {
    filtered = [...filtered].sort((a, b) => b.priceNum - a.priceNum);
  }

  productListEl.textContent = '';
  if (filtered.length === 0) {
    const emptyMsg = document.createElement('p');
    emptyMsg.style.gridColumn = 'span 2';
    emptyMsg.style.color = '#64748b';
    emptyMsg.textContent = 'No matching products found.';
    productListEl.appendChild(emptyMsg);
    return;
  }

  for (const p of filtered) {
    const card = document.createElement('div');
    card.className = 'product-card';
    const titleEl = document.createElement('strong');
    titleEl.textContent = p.name;
    const metaEl = document.createElement('span');
    metaEl.style.fontSize = '11px';
    metaEl.style.color = '#64748b';
    metaEl.textContent = `${p.categoryLabel} • ${p.inStock ? 'In stock' : 'Out of stock'}`;
    const priceEl = document.createElement('span');
    priceEl.className = 'price';
    priceEl.textContent = p.price;
    card.append(titleEl, metaEl, priceEl);
    const btn = document.createElement('button');
    btn.className = 'tiny-btn';
    btn.disabled = !p.inStock;
    btn.textContent = p.inStock
      ? `Buy ${p.name.split(' ').slice(0, 2).join(' ')}`
      : `Out of stock (${p.name.split(' ').slice(0, 2).join(' ')})`;
    btn.onclick = () => {
      cartCount++;
      cartCountEl.textContent = String(cartCount);
      log(`Added "${p.name}" to cart!`);
    };
    card.appendChild(btn);
    productListEl.appendChild(card);
  }
}

function applyAllFiltersAndLog(reason: string): void {
  renderProducts(searchInput.value);
  const catText = filterCategory?.options[filterCategory.selectedIndex]?.text ?? 'All';
  const sortText = filterSort?.options[filterSort.selectedIndex]?.text ?? 'Featured';
  const stockText = filterInStock?.checked ? ' • In stock only' : '';
  log(`${reason}: "${searchInput.value || 'All'}" | ${catText} | ${sortText}${stockText}`);
}

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  applyAllFiltersAndLog('Searched & filtered products');
});

filterCategory?.addEventListener('change', () => applyAllFiltersAndLog('Filtered by category'));
filterSort?.addEventListener('change', () => applyAllFiltersAndLog('Updated sort order'));
filterInStock?.addEventListener('change', () => applyAllFiltersAndLog('Updated stock filter'));
btnResetFilters?.addEventListener('click', () => {
  searchInput.value = '';
  if (filterCategory) filterCategory.value = 'all';
  if (filterSort) filterSort.value = 'featured';
  if (filterInStock) filterInStock.checked = false;
  applyAllFiltersAndLog('Reset filters');
});

document.getElementById('btn-view-cart')?.addEventListener('click', () => {
  log(`Opening Cart (${cartCount} item(s)).`);
});

document.getElementById('btn-track-order')?.addEventListener('click', () => {
  log('Order #FM-2026 is out for delivery — estimated arrival today at 3:30 PM.');
});

checkoutForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(checkoutForm);
  const name = String(data.get('fullName') || '').trim() || 'Customer';
  log(`🎉 Order placed successfully for ${name}!`);
});

document.getElementById('btn-clear-cart')?.addEventListener('click', () => {
  cartCount = 0;
  cartCountEl.textContent = '0';
  log('Removed all items from cart.');
});

renderProducts();

// Wire local Simulator Bar to __nudgeCompanion
type CompanionApi = {
  ready?: Promise<void>;
  setEnabled: (v: boolean) => Promise<void>;
  setControlMode: (m: 'two_motion' | 'single_switch') => void;
  handleCommand: (c: 'PREV' | 'NEXT' | 'SELECT' | 'BACK', count: boolean) => void;
  getStatus: () => { enabled: boolean; globalEnabled?: boolean; hiddenLocally?: boolean };
};

const sbToggle = document.getElementById('sb-toggle') as HTMLButtonElement;
const sbMode = document.getElementById('sb-mode') as HTMLButtonElement;
let singleMode = false;

function getCompanion(): CompanionApi | undefined {
  return getSandboxCompanionBridge() as unknown as CompanionApi | undefined;
}

function syncSandboxToggleButton(): void {
  const api = getCompanion();
  if (!api) return;
  sbToggle.textContent = api.getStatus().enabled ? 'Disable Nudge' : 'Enable Nudge';
}

void getCompanion()?.ready?.then(syncSandboxToggleButton);

sbToggle.onclick = async () => {
  const api = getCompanion();
  if (!api) return;
  const next = !api.getStatus().enabled;
  await api.setEnabled(next);
  syncSandboxToggleButton();
};

sbMode.onclick = () => {
  const api = getCompanion();
  if (!api) return;
  singleMode = !singleMode;
  api.setControlMode(singleMode ? 'single_switch' : 'two_motion');
  sbMode.textContent = singleMode ? 'Mode: 1-Gesture' : 'Mode: 2-Gesture';
};

document.getElementById('sb-prev')?.addEventListener('click', () => {
  getCompanion()?.handleCommand('PREV', true);
});
document.getElementById('sb-next')?.addEventListener('click', () => {
  getCompanion()?.handleCommand('NEXT', true);
});
document.getElementById('sb-select')?.addEventListener('click', () => {
  getCompanion()?.handleCommand('SELECT', true);
});
document.getElementById('sb-back')?.addEventListener('click', () => {
  getCompanion()?.handleCommand('BACK', true);
});
