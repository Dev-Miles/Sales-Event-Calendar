import './globals.css'
export const metadata = { title: 'Sales Event Calendar & Venue Booking' }
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="bg-slate-100 text-slate-900">{children}</body></html>
}
