import { useEffect } from "react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/button";
import { PersonalizeApp } from "@/components/PersonalizeApp";
import { generateWhatsAppLink, trackWhatsAppClick } from "@/lib/constants";
import { trackSelectPersonalizer } from "@/lib/analytics";
import { ArrowRight, Phone } from "lucide-react";

const LEAD_TIME = "a partir de 5 dias úteis, conforme a quantidade";

const faqs = [
  {
    question: "Tem quantidade mínima?",
    answer:
      "Não. Produzimos a partir de 1 peça nas cores de pronta-entrega. Cores sob medida exigem mínimo de 10 peças.",
  },
  {
    question: "Como envio minha arte?",
    answer:
      "Na etapa da arte você envia o logo (PNG sem fundo, SVG ou JPG) e posiciona na peça. Se não tiver arte pronta, descreva nas observações: nossa equipe cria ou adapta a partir de referências.",
  },
  {
    question: "O valor mostrado já é o final?",
    answer:
      "É um valor de referência. Depois do envio você recebe no WhatsApp a prova digital gratuita com o valor final e o frete para aprovar antes da produção.",
  },
  {
    question: "Qual o prazo?",
    answer: `A produção leva ${LEAD_TIME}, contados a partir da aprovação da arte. O frete para todo o Brasil é calculado à parte.`,
  },
];

export default function Personalize() {
  useEffect(() => {
    // Origem aproximada: referrer interno (de qual página o usuário veio)
    const ref = typeof document !== "undefined" ? document.referrer : "";
    let source = "direct";
    try {
      if (ref) {
        const url = new URL(ref);
        if (url.hostname === window.location.hostname) {
          source = url.pathname || "direct";
        } else {
          source = "external";
        }
      }
    } catch {
      source = "unknown";
    }
    trackSelectPersonalizer(source);
  }, []);

  const handleWhatsAppClick = () => {
    trackWhatsAppClick("Personalizador Online", "Personalize", "page-cta");
    window.open(
      generateWhatsAppLink("Personalizador Online - Duvidas", "Personalize", "page-cta"),
      "_blank",
    );
  };

  return (
    <Layout>
      <section className="bg-hero-gradient text-primary-foreground py-16 md:py-24">
        <div className="container-custom">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="text-4xl md:text-5xl lg:text-6xl font-extrabold mb-6 text-white text-balance">
              Monte seu pedido
              <br />
              <span className="text-[hsl(47_93%_60%)]">do seu jeito, direto da fábrica.</span>
            </h1>

            <p className="text-lg md:text-xl text-white/90 mb-8 max-w-2xl mx-auto text-pretty">
              Escolha a peça, as quantidades e a arte. Você recebe a prova digital gratuita no
              WhatsApp e a produção começa {LEAD_TIME}.
            </p>

            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button
                variant="hero"
                size="xl"
                className="gap-2"
                onClick={() => {
                  const appSlot = document.getElementById("personalize-app-slot");
                  if (appSlot) appSlot.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                Começar meu pedido
                <ArrowRight className="h-5 w-5" aria-hidden />
              </Button>
              <Button variant="heroOutline" size="xl" onClick={handleWhatsAppClick} className="gap-2">
                <Phone className="h-5 w-5" />
                Preciso de ajuda
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="py-10 md:py-16 bg-muted/50">
        <div className="container-custom">
          <div id="personalize-app-slot" className="scroll-mt-28">
            <PersonalizeApp />
          </div>
        </div>
      </section>

      <section className="section-padding bg-background">
        <div className="container-custom">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-bold text-foreground mb-8 text-center">Dúvidas frequentes</h2>

            <dl className="divide-y divide-border">
              {faqs.map((faq) => (
                <div key={faq.question} className="py-5">
                  <dt className="font-semibold text-foreground mb-2">{faq.question}</dt>
                  <dd className="text-muted-foreground">{faq.answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>
    </Layout>
  );
}
