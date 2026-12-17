/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
const fs = require('fs');
let c = fs.readFileSync('src/pages/Settings.tsx', 'utf8');
const replacement = `
export default function SettingsWithErrorBoundary() { 
  return <ErrorBoundary><Settings /></ErrorBoundary>; 
}
class ErrorBoundary extends React.Component<any, any> { 
  constructor(props: any) { super(props); this.state = { hasError: false, error: null }; } 
  static getDerivedStateFromError(error: any) { return { hasError: true, error }; } 
  render() { 
    if (this.state.hasError) { 
      return <div style={{color:'red', padding:'20px'}}><h1>Error!</h1><pre>{this.state.error?.stack || this.state.error?.message}</pre></div>; 
    } 
    return this.props.children; 
  } 
}`;
c = c.replace('export default Settings;', replacement);
fs.writeFileSync('src/pages/Settings.tsx', c);
