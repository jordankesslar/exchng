'use client';

import { AdminConsole } from '@/components/admin/AdminConsole';

// Staff console. It is served from the trader origin here rather than the
// separate ADMIN_URL deployment task.md specifies; the admin token is signed
// with its own secret and held only in memory, never read from the shared
// cookie jar.
export default function AdminPage() {
  return <AdminConsole />;
}
