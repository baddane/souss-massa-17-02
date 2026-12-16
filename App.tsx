
import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import Header from './components/Header';
import Footer from './components/Footer';
import Home from './pages/Home';
import Offers from './pages/Offers';
import JobDetail from './pages/JobDetail';
import Admin from './pages/Admin';
import Contact from './pages/Contact';
import DepotCv from './pages/DepotCv';
import NotFound from './pages/NotFound';
import CompanyRegister from './pages/CompanyRegister';
import CompanyLogin from './pages/CompanyLogin';
import CompanyDashboard from './pages/CompanyDashboard';
import CandidateRegister from './pages/CandidateRegister';
import CandidateLogin from './pages/CandidateLogin';
import CandidateDashboard from './pages/CandidateDashboard';
import Observatoire from './pages/Observatoire';
import ObservatoireArticle from './pages/ObservatoireArticle';
import Outils from './pages/Outils';
import CvBuilder from './pages/outils/CvBuilder';
import LettreMotivation from './pages/outils/LettreMotivation';
import SalaireNet from './pages/outils/SalaireNet';
import AnalyseCv from './pages/outils/AnalyseCv';
import ProjetProfessionnel from './pages/outils/ProjetProfessionnel';
import Recruter from './pages/Recruter';
import CvthequeGratuite from './pages/CvthequeGratuite';
import CabinetRecrutementAgadir from './pages/CabinetRecrutementAgadir';
import CompanyJobs from './pages/CompanyJobs';
import CityJobs from './pages/CityJobs';
import CvthequePublique from './pages/CvthequePublique';
import CvthequeProfil from './pages/CvthequeProfil';
import CvthequeConsentement from './pages/CvthequeConsentement';
import { AuthProvider } from './contexts/AuthContext';
import { LanguageProvider, useLanguage } from './src/i18n/LanguageContext';
import { ConfirmProvider } from './src/hooks/useConfirm';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

const AppShell: React.FC = () => {
  const { isRTL } = useLanguage();
  return (
    <Router>
      <ScrollToTop />
      <div className="min-h-screen flex flex-col bg-gray-50">
        <Header />
        <main id="main-content" className="flex-grow">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/offres" element={<Offers />} />
            <Route path="/offres/:ville" element={<CityJobs />} />
            <Route path="/emploi/:slug" element={<JobDetail />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/deposer-mon-cv" element={<DepotCv />} />
            <Route path="/observatoire" element={<Observatoire />} />
            <Route path="/observatoire/:slug" element={<ObservatoireArticle />} />
            <Route path="/outils" element={<Outils />} />
            <Route path="/outils/cv" element={<CvBuilder />} />
            <Route path="/outils/lettre-motivation" element={<LettreMotivation />} />
            <Route path="/outils/salaire-net" element={<SalaireNet />} />
            <Route path="/outils/analyse-cv" element={<AnalyseCv />} />
            <Route path="/outils/projet-professionnel" element={<ProjetProfessionnel />} />
            <Route path="/recruter" element={<Recruter />} />
            <Route path="/recruter/:ville" element={<Recruter />} />
            <Route path="/cvtheque-gratuite" element={<CvthequeGratuite />} />
            <Route path="/cvtheque" element={<CvthequePublique mode="hub" />} />
            <Route path="/cvtheque/metier/:slug" element={<CvthequePublique mode="metier" />} />
            <Route path="/cvtheque/ville/:slug" element={<CvthequePublique mode="ville" />} />
            <Route path="/cvtheque/profil/:code" element={<CvthequeProfil />} />
            <Route path="/cvtheque/consentement" element={<CvthequeConsentement />} />
            <Route path="/cabinet-recrutement-agadir" element={<CabinetRecrutementAgadir />} />
            <Route path="/recrutement/:slug" element={<CompanyJobs />} />
            <Route path="/inscription-entreprise" element={<CompanyRegister />} />
            <Route path="/connexion-entreprise" element={<CompanyLogin />} />
            <Route path="/espace-entreprise" element={<CompanyDashboard />} />
            <Route path="/inscription-candidat" element={<CandidateRegister />} />
            <Route path="/connexion-candidat" element={<CandidateLogin />} />
            <Route path="/espace-candidat" element={<CandidateDashboard />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Footer />
      </div>
      <ToastContainer
        position="top-center"
        autoClose={3000}
        hideProgressBar
        newestOnTop
        closeOnClick
        pauseOnHover
        rtl={isRTL}
      />
    </Router>
  );
};

const App: React.FC = () => {
  return (
    <HelmetProvider>
      <LanguageProvider>
        {/* A l'interieur de LanguageProvider : la modale de confirmation est traduite. */}
        <ConfirmProvider>
          <AuthProvider>
            <AppShell />
          </AuthProvider>
        </ConfirmProvider>
      </LanguageProvider>
    </HelmetProvider>
  );
};

export default App;
