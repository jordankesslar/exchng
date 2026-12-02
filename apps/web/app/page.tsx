import { HomePage } from '@/components/home/HomePage';

// Authentication and the app chrome are handled by MainLayout in the root
// layout, so each route only renders its own content.
export default function Page() {
  return <HomePage />;
}
