import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes, useMatch } from "react-router";
import { PaperStockProvider } from "./modules/paper-surface";
import { StageTransitionProvider } from "./modules/stage-transition";
import { LibraryRoute } from "./routes/LibraryRoute";

const ReaderRoute = lazy(() =>
  import("./routes/ReaderRoute").then((m) => ({ default: m.ReaderRoute })),
);

function AppShell() {
  const readerMatch = useMatch("/zine/:slug");
  const isReaderOpen = Boolean(readerMatch);

  return (
    <>
      <div aria-hidden={isReaderOpen || undefined}>
        <LibraryRoute />
      </div>
      <Routes>
        <Route path="/" element={null} />
        <Route
          path="/zine/:slug"
          element={
            <Suspense fallback={null}>
              <ReaderRoute />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export function App() {
  return (
    <PaperStockProvider>
      <StageTransitionProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </StageTransitionProvider>
    </PaperStockProvider>
  );
}

export default App;
