import React, { lazy, Suspense, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';

import { Skeleton } from '@client/src/components/ui/skeleton';
import { RuntimeGate, EnvironmentPage } from './components/Runtime';
import Layout from './components/Layout';
import ScanPage from './pages/Scan';
import NotFound from './pages/NotFound/NotFound';

const WorkbenchPage = lazy(() => import('./pages/Workbench/WorkbenchPage'));
const BotPage = lazy(() => import('./pages/Bot/BotPage'));
const SourcesPage = lazy(() => import('./pages/Scan/SourcesPage'));
const LedgerPage = lazy(() => import('./pages/Ledger'));
const RulesPage = lazy(() => import('./pages/Rules'));

const PageFallback = () => (
  <div className="mx-auto w-full max-w-[1440px] space-y-4 px-6 py-6">
    <Skeleton className="h-8 w-48" />
    <Skeleton className="h-4 w-72" />
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: 4 }).map((_, index) => (
        <Skeleton key={index} className="h-20 w-full" />
      ))}
    </div>
    <Skeleton className="h-64 w-full" />
  </div>
);

const page = (node: ReactNode) => <Suspense fallback={<PageFallback />}>{node}</Suspense>;

import governancePreview from './governance/preview.html?raw';

const RoutesComponent = () => {
  if (new URLSearchParams(window.location.search).get('preview') === 'governance') {
    return <RuntimeGate><iframe title="数据治理中心 · 独立样例" sandbox="allow-scripts" className="h-screen w-full border-0" srcDoc={governancePreview} /></RuntimeGate>;
  }
  return (
    <RuntimeGate><Routes>
      <Route element={<Layout />}>
        <Route path="runtime" element={<EnvironmentPage />} />
        <Route index element={<ScanPage />} />
        <Route path="bot" element={page(<BotPage />)} />
        <Route path="sources" element={page(<SourcesPage />)} />
        <Route path="ledger" element={page(<LedgerPage />)} />
        <Route path="rules" element={page(<RulesPage />)} />
      </Route>
      <Route path="workbench" element={page(<WorkbenchPage />)} />
      <Route path="*" element={<NotFound />} />
    </Routes></RuntimeGate>
  );
};

export default RoutesComponent;
