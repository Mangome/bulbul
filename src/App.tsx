import { MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/feedback/ErrorBoundary';
import { ToastContainer } from './components/feedback/ToastContainer';
import { initSettings } from './stores/initSettings';
import MainPage from './windows/MainPage';

function AppContent() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    initSettings()
      .catch(err => console.error('初始化设置失败:', err))
      .finally(() => setReady(true));
  }, []);

  return ready ? <MainPage /> : null;
}

function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AppContent />
        <ToastContainer />
      </MotionConfig>
    </ErrorBoundary>
  );
}

export default App;
