// Unambiguous dates for a global audience: "2 Dec 2026", never "02/12/2026".
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
