// Os textos do app. A chave é a própria frase em inglês: sem aninhamento e sem
// namespace na chave, então "." e ":" valem como letras comuns. O app só fala
// inglês desde a 3.4.0; o catálogo fica para as frases cujo texto na tela
// difere da chave. O catálogo vai embutido no bundle, por isso não há
// carregamento assíncrono nem Suspense.
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import english from "../locales/en/common.json";

void i18next.use(initReactI18next).init({
  resources: { en: { translation: english } },
  lng: "en",
  fallbackLng: "en",
  supportedLngs: ["en"],
  defaultNS: "translation",
  ns: ["translation"],
  keySeparator: false,
  nsSeparator: false,
  returnNull: false,
  returnEmptyString: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export default i18next;
