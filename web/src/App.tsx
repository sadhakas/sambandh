import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Button } from '@/components/ui/button';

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
      <Routes>
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  );
}
