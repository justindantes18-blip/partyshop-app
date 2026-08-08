// -- STORAGE ENGINE ------------------------------------------
const DB = {
  _p:'yps_',
  get(k){ try { return JSON.parse(sessionStorage.getItem(this._p + k)); } catch { return null; } },
  set(k,v){ try { sessionStorage.setItem(this._p + k, JSON.stringify(v)); } catch(e) {} },
  init(){
    ['bookings','inventory','packages','transactions','notifications','activity','revenueHistory','cart']
      .forEach(k => {
        if (!this.get(k)) this.set(k, []);
      });
  },
  bookings(){ return this.get('bookings') || []; },
  inventory(){ return this.get('inventory') || []; },
  packages(){ return this.get('packages') || []; },
  transactions(){ return this.get('transactions') || []; },
  notifications(){ return this.get('notifications') || []; },
  activity(){ return this.get('activity') || []; },
  cart(){
    const stored = this.get('cart') || [];
    const normalized = normalizeCustomerCart(stored);
    if (JSON.stringify(stored) !== JSON.stringify(normalized)) this.set('cart', normalized);
    return normalized;
  },
  revenueHistory(){ return this.get('revenueHistory') || []; },
};
