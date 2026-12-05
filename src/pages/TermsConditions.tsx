import { LegalPage } from '../components/marketing/LegalPage';
import { TERMS_OF_SERVICE } from '../lib/legal-content';

export default function TermsConditions() {
  return <LegalPage doc={TERMS_OF_SERVICE} current="/terms-conditions" />;
}
