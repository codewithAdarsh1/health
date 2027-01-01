import { AppProvider, useApp } from './context/AppContext';
import { AppShell } from './components/AppShell';
import { AuthScreen, OnboardingWizard } from './components/AuthOnboarding';
import { VoiceBar } from './components/VoiceBar';
import { ConsentWhatsAppModal } from './components/ConsentWhatsAppModal';
import { LiveVisitOverlay } from './components/LiveVisitOverlay';
import { AiTransparencyModal } from './components/AiTransparencyModal';
import { HomeView } from './views/HomeView';
import { MedsView } from './views/MedsView';
import { ScanCheckView } from './views/ScanCheckView';
import { VisitView } from './views/VisitView';
import { ProfileView } from './views/ProfileView';
import { useState } from 'react';

function AppRouter() {
  const {
    ready,
    authenticated,
    store,
    activeTab,
    setActiveTab,
    liveVisitOpen,
    setLiveVisitOpen,
    aiModalOpen,
    setAiModalOpen,
    toast,
    lang,
  } = useApp();
  const [liveSeedTranscript, setLiveSeedTranscript] = useState('');

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50">
        <div className="h-9 w-9 animate-spin rounded-full border-3 border-teal-200 border-t-teal-600" />
      </div>
    );
  }

  if (!authenticated) {
    return <AuthScreen />;
  }

  if (!store.profile.onboardingCompleted) {
    return <OnboardingWizard />;
  }

  return (
    <AppShell>
      {activeTab === 'home' && <HomeView />}
      {activeTab === 'meds' && <MedsView />}
      {activeTab === 'scan' && <ScanCheckView />}
      {activeTab === 'visit' && <VisitView />}
      {activeTab === 'profile' && <ProfileView />}
      <VoiceBar />
      <ConsentWhatsAppModal />
      <AiTransparencyModal open={aiModalOpen} onClose={() => setAiModalOpen(false)} />
      <LiveVisitOverlay
        open={liveVisitOpen}
        initialTranscript={liveSeedTranscript}
        onClose={(finalText) => {
          setLiveSeedTranscript(finalText);
          setLiveVisitOpen(false);
        }}
        onFinishAndExtract={(finalText) => {
          setLiveSeedTranscript(finalText);
          setLiveVisitOpen(false);
          setActiveTab('visit');
          // Save draft transcript immediately via VisitView review OR allow editing
          if (finalText.trim()) {
            // Store event in sessionStorage briefly so VisitView hydrates cleanly for one-click review
            try {
              sessionStorage.setItem('swasthyasathi_pending_visit_transcript', finalText.trim());
            } catch {
              // ignore
            }
            window.dispatchEvent(new CustomEvent('swasthyasathi:visit-transcript', { detail: finalText.trim() }));
            toast(
              lang === 'ne'
                ? 'भेट ट्रान्सक्रिप्ट तयार छ — विवरण जाँच्नुहोस्'
                : 'Consultation captured — review extracted draft',
              'success',
            );
          }
        }}
      />
    </AppShell>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppRouter />
    </AppProvider>
  );
}
