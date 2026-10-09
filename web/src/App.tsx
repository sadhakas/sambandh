import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Button } from '@/components/ui/button';

const LocalDbPage = import.meta.env.DEV
  ? lazy(() => import('@/dev/LocalDbPage').then((m) => ({ default: m.LocalDbPage })))
  : null;

function Home() {
  return (
    <main className="mx-auto max-w-md p-4">
      <h1 className="text-xl font-semibold">Sambandh</h1>
      <Button className="mt-4">Dev harness</Button>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense>
        <Routes>
          {LocalDbPage && <Route path="/dev/localdb" element={<LocalDbPage />} />}
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
