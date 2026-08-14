// -- STORAGE ENGINE ------------------------------------------
const DB = {
  _p:'yps_',
  get(k){ try { return JSON.parse(sessionStorage.getItem(this._p + k)); } catch { return null; } },
  set(k,v){ try { sessionStorage.setItem(this._p + k, JSON.stringify(v)); } catch(e) {} },
  init(){
    ['bookings','cart']
      .forEach(k => {
        if (!this.get(k)) this.set(k, []);
      });
  },
  bookings(){ return this.get('bookings') || []; },
  cart(){
    const stored = this.get('cart') || [];
    const normalized = normalizeCustomerCart(stored);
    if (JSON.stringify(stored) !== JSON.stringify(normalized)) this.set('cart', normalized);
    return normalized;
  },
};
