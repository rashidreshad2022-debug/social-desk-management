// Integer (cent) arithmetic that mirrors billing.py: line net = round_half_up(qty × price) − discount,
// tax rounded per discounted line, then summed. No floats anywhere.
export const TAX_STATUS = ['taxable', 'exempt', 'zero_rated', 'not_collected'];
const TAXES = new Set(['GST', 'HST', 'PST', 'QST', 'RST']);
const MAX_CENTS = 1_000_000_000n; // CAD 10,000,000.00

export function parseFixed(raw, places, what) {
  const s = String(raw ?? '').trim();
  if (s.length > 20 || !new RegExp(`^[0-9]+(?:\\.[0-9]{1,${places}})?$`).test(s)) {
    throw new Error(`${what}: use a non-negative number with at most ${places} decimals.`);
  }
  const [i, f = ''] = s.split('.');
  return BigInt(i + f.padEnd(places, '0'));
}

const div = (n, d) => (n * 2n + d) / (2n * d); // round half up for non-negative n

export function centsToString(c) {
  const v = BigInt(c);
  return `${v / 100n}.${String(v % 100n).padStart(2, '0')}`;
}

export function computeTotals(items, { kind, paid = '0' } = {}) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 60) throw new Error('Add 1 to 60 line items.');
  let subtotal = 0n;
  const taxTotals = new Map();
  const lines = items.map((it, n) => {
    const desc = String(it.description ?? '').replace(/\s+/g, ' ').trim();
    if (!desc || desc.length > 360) throw new Error(`Line ${n + 1}: enter a description (max 360 characters).`);
    const qty = parseFixed(it.quantity, 3, `Line ${n + 1} quantity`);
    const price = parseFixed(it.unit_price, 2, `Line ${n + 1} unit price`);
    const discount = parseFixed(it.discount || '0', 2, `Line ${n + 1} discount`);
    const net = div(qty * price, 1000n) - discount;
    if (qty <= 0n || net < 0n || net > MAX_CENTS) throw new Error(`Line ${n + 1}: check quantity, price and discount.`);
    const status = it.tax_status;
    const taxes = it.taxes ?? {};
    if (!TAX_STATUS.includes(status) || (Object.keys(taxes).length > 0) !== (status === 'taxable')) {
      throw new Error(`Line ${n + 1}: choose a tax status; taxable lines need a confirmed rate.`);
    }
    if (taxes.GST && taxes.HST) throw new Error(`Line ${n + 1}: do not charge both GST and HST.`);
    const lineTaxes = [];
    for (const [tax, rateRaw] of Object.entries(taxes).sort()) {
      if (!TAXES.has(tax)) throw new Error(`Line ${n + 1}: unknown tax ${tax}.`);
      const rate = parseFixed(rateRaw, 4, `Line ${n + 1} ${tax} rate`); // rate × 10^4
      if (rate <= 0n || rate > 1_000_000n) throw new Error(`Line ${n + 1}: enter a positive tax percentage.`);
      const amount = div(net * rate, 1_000_000n);
      const mark = `${tax} ${stripZeros(String(rateRaw))}%`;
      taxTotals.set(mark, (taxTotals.get(mark) ?? 0n) + amount);
      lineTaxes.push({ tax, rate: String(rateRaw), amount_cents: Number(amount) });
    }
    subtotal += net;
    return { description: desc, net_cents: Number(net), taxes: lineTaxes };
  });
  const taxTotal = [...taxTotals.values()].reduce((a, b) => a + b, 0n);
  const total = subtotal + taxTotal;
  const paidCents = parseFixed(paid || '0', 2, 'Payments');
  if (paidCents > total || (kind === 'quote' && paidCents > 0n)) throw new Error('Payments cannot exceed the total; quotes do not record payments.');
  return {
    lines,
    subtotal_cents: Number(subtotal),
    tax_cents: Number(taxTotal),
    taxes: [...taxTotals].map(([mark, c]) => ({ mark, amount_cents: Number(c) })),
    total_cents: Number(total),
    paid_cents: Number(paidCents),
    balance_cents: Number(total - paidCents),
  };
}

function stripZeros(s) {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}
