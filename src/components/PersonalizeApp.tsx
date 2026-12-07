
import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Image as KonvaImage, Layer, Rect, Stage, Text, Transformer } from "react-konva";
import { Button } from "@/components/ui/button";
import { WHATSAPP_NUMBER, trackWhatsAppClick, STOCK_COLORS, CUSTOM_COLOR_MIN_QTY } from "@/lib/constants";
import {
  trackViewItem,
  trackBeginCustomize,
  trackBeginCheckout,
  trackGenerateLead,
  trackLeadError,
  isProductCategory,
} from "@/lib/analytics";
import { getProductImage } from "@/lib/productImages";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  MessageCircle,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  Type,
} from "lucide-react";

const CANVAS_W = 900;
const CANVAS_H = 900;

type Side = "front" | "back";
type StepId = "product" | "details" | "customize" | "contact";

type TextDesignItem = {
  id: string;
  type: "text";
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  fill: string;
  align: "left" | "center" | "right";
  rotation: number;
  fontFamily: string;
};

type ImageDesignItem = {
  id: string;
  type: "image";
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

type DesignItem = TextDesignItem | ImageDesignItem;

type CanvasNode = {
  getClientRect: (config?: unknown) => { x: number; y: number; width: number; height: number };
  x: (value?: number) => number;
  y: (value?: number) => number;
  scaleX: (value?: number) => number;
  scaleY: (value?: number) => number;
  width: (value?: number) => number;
  height: (value?: number) => number;
  rotation: (value?: number) => number;
};

type StageRefShape = {
  findOne: (selector: string) => unknown;
  toDataURL?: (config?: { pixelRatio?: number }) => string;
  toCanvas?: (config?: { pixelRatio?: number }) => HTMLCanvasElement;
};

/**
 * Preview em JPEG com fundo branco (~5-8x menor que PNG). O PDF do backend só
 * aceita PNG/JPG; a arte original do cliente continua indo sem compressão.
 */
const stageToJpegDataUrl = (stage: StageRefShape, pixelRatio: number): string | undefined => {
  if (stage.toCanvas) {
    try {
      const source = stage.toCanvas({ pixelRatio });
      const canvas = document.createElement("canvas");
      canvas.width = source.width;
      canvas.height = source.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(source, 0, 0);
        return canvas.toDataURL("image/jpeg", 0.9);
      }
    } catch {
      // cai no PNG abaixo
    }
  }
  return stage.toDataURL?.({ pixelRatio });
};

type TransformerRefShape = {
  nodes: (nodes: unknown[]) => void;
  getLayer: () => { batchDraw: () => void } | null;
};

type ProductOption = {
  id: string;
  name: string;
  subtitle: string;
  unitPrice: number;
  sizes: string[];
  sides: Side[];
  catalogImageId: string;
};

type PrintProfilesBySide = Record<
  Side,
  Record<string, { label: string; rect: { x: number; y: number; w: number; h: number } }>
>;

type UploadedArtwork = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
  objectUrl: string;
  side: Side;
  addedAt: string;
};

type ArtworkForBackend = Omit<UploadedArtwork, "objectUrl">;

type OrderApiPayload = {
  orderCode: string;
  submittedAt: string;
  source: string;
  product: {
    id: string;
    name: string;
    unitPrice: number;
    colorHex: string;
  };
  quantities: Record<string, number>;
  totals: {
    totalQty: number;
    totalPrice: number;
  };
  shipping: {
    freight: "to_be_calculated";
    note: string;
  };
  customization: {
    sideProfiles: Record<Side, string>;
    sidePrintAreas: Record<Side, { label: string; rect: { x: number; y: number; w: number; h: number } }>;
    sideItemsCount: Record<Side, number>;
    sideItems: Record<Side, DesignItem[]>;
    stage: { width: number; height: number };
    mockups: Partial<Record<Side, string>>;
    previews: Partial<Record<Side, string>>;
  };
  assets: {
    artworks: ArtworkForBackend[];
  };
  requestedOutputs: {
    package: "zip";
    documents: string[];
  };
  customer: {
    name: string;
    company: string;
    whatsapp: string;
    email: string;
    city: string;
    deadline: string;
    notes: string;
  };
};

type OrderApiResponse = {
  id?: string;
  orderId?: string;
  reference?: string;
  message?: string;
  drive?: {
    uploaded?: boolean;
    link?: string;
  };
};

type OrderApiResult = {
  ok: boolean;
  skipped?: boolean;
  orderId?: string;
  error?: string;
  message?: string;
};

const DEFAULT_SIDES: Side[] = ["front", "back"];
const IS_LOCALHOST =
  typeof window !== "undefined" &&
  ["localhost", "127.0.0.1"].includes(window.location.hostname);
const ORDER_API_URL = String(
  import.meta.env.VITE_ORDER_API_URL ?? (IS_LOCALHOST ? "/api/orders" : ""),
).trim();
// Tempo máximo que o cliente espera a confirmação do backend antes do WhatsApp abrir.
const WHATSAPP_MAX_WAIT_MS = 6000;

/** Tela mostrada na aba pré-aberta enquanto o pedido é salvo (antes era about:blank vazio). */
const writeWhatsAppWaitingPage = (win: Window) => {
  try {
    win.document.title = "Abrindo WhatsApp…";
    win.document.body.innerHTML = `
      <div style="font-family:system-ui,-apple-system,sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#F5F1EC;color:#082C4A;text-align:center;padding:24px">
        <div style="width:44px;height:44px;border:4px solid #d7e3ea;border-top-color:#25D366;border-radius:50%;animation:s 0.8s linear infinite"></div>
        <p style="font-size:18px;font-weight:600;margin:0">Salvando seu pedido…</p>
        <p style="font-size:14px;opacity:.7;margin:0">O WhatsApp abre em instantes com tudo preenchido.</p>
        <style>@keyframes s{to{transform:rotate(360deg)}}</style>
      </div>`;
  } catch {
    // Alguns navegadores não permitem escrever na janela: segue com a aba em branco.
  }
};

// Preços de referência (a partir de, por peça, 1 unidade) — confirme no orçamento final
const PRODUCTS: ProductOption[] = [
  {
    id: "tshirt",
    name: "Camiseta",
    subtitle: "Malha premium e caimento leve.",
    unitPrice: 59.9,
    sizes: ["P", "M", "G", "GG"],
    sides: ["front", "back"],
    catalogImageId: "t-shirt",
  },
  {
    id: "polo",
    name: "Camisa polo",
    subtitle: "Visual elegante para equipes.",
    unitPrice: 79.9,
    sizes: ["P", "M", "G", "GG"],
    sides: ["front", "back"],
    catalogImageId: "camisa-polo",
  },
  {
    id: "bone",
    name: "Boné",
    subtitle: "Alta visibilidade para marca.",
    unitPrice: 39.9,
    sizes: ["UN"],
    sides: ["front", "back"],
    catalogImageId: "bones",
  },
  {
    id: "ecobag",
    name: "Ecobag",
    subtitle: "Sustentável e com boa área de estampa.",
    unitPrice: 34.9,
    sizes: ["UN"],
    sides: ["front", "back"],
    catalogImageId: "ecobag",
  },
  {
    id: "moletom",
    name: "Moletom",
    subtitle: "Conforto para uniformes e campanhas.",
    unitPrice: 109.9,
    sizes: ["P", "M", "G", "GG"],
    sides: ["front", "back"],
    catalogImageId: "moletom-canguru",
  },
];

const STEP_ORDER: { id: StepId; label: string; shortLabel: string }[] = [
  { id: "product", label: "Produto", shortLabel: "Produto" },
  { id: "details", label: "Quantidades", shortLabel: "Qtd." },
  { id: "customize", label: "Personalizar", shortLabel: "Arte" },
  { id: "contact", label: "Seus dados", shortLabel: "Dados" },
];

const LEAD_TIME_COPY = "a partir de 5 dias úteis, conforme a quantidade";

/** Nome legível da cor (estoque) — o WhatsApp e o resumo não mostram mais o hex cru. */
const colorLabel = (hex: string) => {
  const stock = STOCK_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase());
  return stock ? stock.name : `Personalizada (${hex.toUpperCase()})`;
};

/** Luminância relativa simples para escolher texto claro/escuro sobre a peça. */
const isDarkColor = (hex: string) => {
  const value = hex.replace("#", "");
  if (value.length !== 6) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
};

const phoneDigits = (value: string) => value.replace(/\D/g, "").slice(0, 11);

/** Máscara (21) 99999-9999 enquanto digita. */
const formatPhone = (value: string) => {
  const d = phoneDigits(value);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/** Detecta logo com fundo sólido (cantos opacos) para avisar o cliente. */
const hasOpaqueBackground = (image: HTMLImageElement) => {
  try {
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0, size, size);
    const corners = [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1],
    ];
    return corners.every(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] > 250);
  } catch {
    return false;
  }
};

const MOCKUP_URLS: Record<Side, string> = {
  front: "/assets/tshirt-front.png",
  back: "/assets/tshirt-back.png",
};

const MASK_URLS: Record<Side, string> = {
  front: "/assets/tshirt-front-mask-soft.png",
  back: "/assets/tshirt-back-mask.png",
};

const SIDE_LABEL: Record<Side, string> = {
  front: "Frente",
  back: "Costas",
};

// Só fontes que de fato renderizam no navegador do cliente (a lista antiga tinha
// 21 opções, várias não carregadas, que caíam na fonte padrão sem aviso).
const FONT_OPTIONS: string[] = [
  "Plus Jakarta Sans",
  "Arial",
  "Verdana",
  "Trebuchet MS",
  "Georgia",
  "Times New Roman",
  "Courier New",
  "Impact",
];

const DEFAULT_PRINT_PROFILES: PrintProfilesBySide = {
  front: {
    center: { label: "Centro", rect: { x: 310, y: 260, w: 280, h: 360 } },
    chest: { label: "Peito esquerdo", rect: { x: 480, y: 220, w: 125, h: 125 } },
    full: { label: "Frente grande", rect: { x: 270, y: 230, w: 360, h: 430 } },
  },
  back: {
    center: { label: "Centro", rect: { x: 310, y: 250, w: 280, h: 380 } },
    upper: { label: "Costas superior", rect: { x: 290, y: 230, w: 320, h: 260 } },
    full: { label: "Costas grande", rect: { x: 270, y: 220, w: 360, h: 440 } },
  },
};

const POLO_PRINT_PROFILES: PrintProfilesBySide = {
  front: {
    center: { label: "Centro", rect: { x: 320, y: 285, w: 260, h: 330 } },
    chest: { label: "Peito esquerdo", rect: { x: 470, y: 250, w: 120, h: 115 } },
    full: { label: "Frente grande", rect: { x: 285, y: 255, w: 330, h: 390 } },
  },
  back: {
    center: { label: "Centro", rect: { x: 320, y: 275, w: 260, h: 340 } },
    upper: { label: "Costas superior", rect: { x: 290, y: 250, w: 320, h: 230 } },
    full: { label: "Costas grande", rect: { x: 275, y: 240, w: 350, h: 410 } },
  },
};

const MOLETOM_PRINT_PROFILES: PrintProfilesBySide = {
  front: {
    center: { label: "Centro", rect: { x: 315, y: 300, w: 270, h: 330 } },
    upperLeft: { label: "Superior esquerdo", rect: { x: 455, y: 255, w: 125, h: 125 } },
  },
  back: DEFAULT_PRINT_PROFILES.back,
};

const BONE_PRINT_PROFILES: PrintProfilesBySide = {
  front: {
    main: { label: "Frente", rect: { x: 295, y: 254, w: 311, h: 206 } },
  },
  back: {
    main: { label: "Costas", rect: { x: 288, y: 209, w: 324, h: 231 } },
  },
};

const ECOBAG_PRINT_PROFILES: PrintProfilesBySide = {
  front: {
    main: { label: "Frente", rect: { x: 282, y: 342, w: 360, h: 400 } },
  },
  back: {
    main: { label: "Costas", rect: { x: 282, y: 342, w: 360, h: 400 } },
  },
};

const PRODUCT_PRINT_PROFILES: Record<string, PrintProfilesBySide> = {
  tshirt: DEFAULT_PRINT_PROFILES,
  polo: POLO_PRINT_PROFILES,
  moletom: MOLETOM_PRINT_PROFILES,
  bone: BONE_PRINT_PROFILES,
  ecobag: ECOBAG_PRINT_PROFILES,
};

type ProductMockupConfig = {
  front: string;
  back?: string;
  masks?: Partial<Record<Side, string>>;
  editorScale?: number;
};

const PRODUCT_MOCKUPS: Record<string, ProductMockupConfig> = {
  tshirt: {
    front: MOCKUP_URLS.front,
    back: MOCKUP_URLS.back,
    masks: {
      front: MASK_URLS.front,
      back: MASK_URLS.back,
    },
  },
  polo: {
    front: "/assets/polo-front.png",
    back: "/assets/polo-back.png",
    masks: {
      front: "/assets/polo-front-mask.png",
      back: "/assets/polo-back-mask.png",
    },
    editorScale: 0.88,
  },
  moletom: {
    front: "/assets/moletom-front.png",
    back: "/assets/moletom-back.png",
    masks: {
      front: "/assets/moletom-front-mask.png",
      back: "/assets/moletom-back-mask.png",
    },
  },
  bone: {
    front: "/assets/bone-front.png",
    back: "/assets/bone-back.png",
    masks: {
      front: "/assets/bone-front-mask.png",
      back: "/assets/bone-back-mask.png",
    },
  },
  ecobag: {
    front: "/assets/ecobag-front.png",
    back: "/assets/ecobag-back.png",
    masks: {
      front: "/assets/ecobag-front-mask.png",
      back: "/assets/ecobag-back-mask.png",
    },
  },
};

function money(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function generateOrderCode(): string {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  const randomCode = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `BCS-${ymd}-${randomCode}`;
}

function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Falha ao ler arquivo para envio ao backend."));
    reader.readAsDataURL(file);
  });
}

function createQtyMap(sizes: string[]): Record<string, number> {
  return sizes.reduce((acc, size) => {
    acc[size] = 0;
    return acc;
  }, {} as Record<string, number>);
}

function useHtmlImage(src?: string | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!src) {
      setImg(null);
      return;
    }

    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.src = src;
    image.onload = () => setImg(image);
    image.onerror = () => setImg(null);
  }, [src]);

  return img;
}

function useAlphaMaskImage(src?: string | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!src) {
      setImg(null);
      return;
    }

    const base = new window.Image();
    base.crossOrigin = "anonymous";
    base.src = src;

    base.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = base.width;
      canvas.height = base.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(base, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      const cornerLum = data[0] * 0.299 + data[1] * 0.587 + data[2] * 0.114;
      const shouldInvert = cornerLum > 200;

      for (let index = 0; index < data.length; index += 4) {
        const lum = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
        let alpha = shouldInvert ? 255 - lum : lum;

        if (alpha < 6) alpha = 0;
        if (alpha > 250) alpha = 255;

        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
        data[index + 3] = alpha;
      }

      ctx.putImageData(imageData, 0, 0);

      const out = new window.Image();
      out.crossOrigin = "anonymous";
      out.src = canvas.toDataURL("image/png");
      out.onload = () => setImg(out);
    };

    base.onerror = () => setImg(null);
  }, [src]);

  return img;
}

function useAlphaFromBaseImage(baseImg: HTMLImageElement | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!baseImg) return;

    const canvas = document.createElement("canvas");
    canvas.width = baseImg.width;
    canvas.height = baseImg.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(baseImg, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    for (let index = 0; index < data.length; index += 4) {
      const alpha = data[index + 3];
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = alpha;
    }

    ctx.putImageData(imageData, 0, 0);

    const out = new window.Image();
    out.crossOrigin = "anonymous";
    out.src = canvas.toDataURL("image/png");
    out.onload = () => setImg(out);
  }, [baseImg]);

  return img;
}

function useMaskedBaseImage(baseImg: HTMLImageElement | null, alphaMaskImg: HTMLImageElement | null) {
  const [out, setOut] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!baseImg || !alphaMaskImg) return;

    const canvas = document.createElement("canvas");
    canvas.width = baseImg.width;
    canvas.height = baseImg.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(alphaMaskImg, 0, 0, canvas.width, canvas.height);

    const outImg = new window.Image();
    outImg.crossOrigin = "anonymous";
    outImg.src = canvas.toDataURL("image/png");
    outImg.onload = () => setOut(outImg);
  }, [baseImg, alphaMaskImg]);

  return out;
}

function useTintedMaskImage(
  baseImg: HTMLImageElement | null,
  alphaMaskImg: HTMLImageElement | null,
  colorHex: string,
) {
  const [out, setOut] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!baseImg || !alphaMaskImg || !colorHex) return;

    const canvas = document.createElement("canvas");
    canvas.width = baseImg.width;
    canvas.height = baseImg.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(alphaMaskImg, 0, 0, canvas.width, canvas.height);

    const outImg = new window.Image();
    outImg.crossOrigin = "anonymous";
    outImg.src = canvas.toDataURL("image/png");
    outImg.onload = () => setOut(outImg);
  }, [baseImg, alphaMaskImg, colorHex]);

  return out;
}

function CanvasImageItem({
  item,
  onSelect,
  onUpdate,
  onClamp,
}: {
  item: ImageDesignItem;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<ImageDesignItem>) => void;
  onClamp: (node: CanvasNode) => void;
}) {
  const image = useHtmlImage(item.src);
  if (!image) return null;

  return (
    <KonvaImage
      id={item.id}
      image={image}
      x={item.x}
      y={item.y}
      width={item.width}
      height={item.height}
      rotation={item.rotation}
      draggable
      onClick={() => onSelect(item.id)}
      onTap={() => onSelect(item.id)}
      onDragMove={(event) => onClamp(event.target as CanvasNode)}
      onDragEnd={(event) => onUpdate(item.id, { x: event.target.x(), y: event.target.y() })}
      onTransformEnd={(event) => {
        const node = event.target as CanvasNode;
        const scaleX = node.scaleX();
        const scaleY = node.scaleY();

        const width = Math.max(10, node.width() * scaleX);
        const height = Math.max(10, node.height() * scaleY);

        node.scaleX(1);
        node.scaleY(1);
        node.width(width);
        node.height(height);

        onUpdate(item.id, {
          x: node.x(),
          y: node.y(),
          rotation: node.rotation(),
          width,
          height,
        });

        onClamp(node);
      }}
    />
  );
}

const inputClass = (hasError: boolean) =>
  `mt-1.5 w-full h-11 rounded-lg border bg-background px-3 text-base md:text-sm text-foreground placeholder:text-[hsl(204_20%_45%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
    hasError ? "border-destructive" : "border-border"
  }`;

function Field({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
        {required && (
          <span className="text-destructive" aria-hidden>
            {" "}*
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function PersonalizeApp() {
  const [step, setStep] = useState<StepId>("product");
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [side, setSide] = useState<Side>("front");
  const [productColor, setProductColor] = useState("#ffffff");
  const [printProfile, setPrintProfile] = useState<Record<Side, string>>({
    front: "center",
    back: "center",
  });
  const [qtyBySize, setQtyBySize] = useState<Record<string, number>>({});
  const [designs, setDesigns] = useState<Record<Side, { items: DesignItem[] }>>({
    front: { items: [] },
    back: { items: [] },
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [customer, setCustomer] = useState({
    name: "",
    company: "",
    whatsapp: "",
    email: "",
    city: "",
    deadline: "",
    notes: "",
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const [editorError, setEditorError] = useState("");
  const [artworkWarning, setArtworkWarning] = useState("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  // Após enviar, o assistente vira uma tela de confirmação (sem reenvio duplicado).
  const [submittedOrder, setSubmittedOrder] = useState<{
    code: string;
    whatsappUrl: string;
    saved: boolean;
  } | null>(null);

  const wizardRef = useRef<HTMLDivElement | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const hasNavigatedRef = useRef(false);
  const isCoarsePointer =
    typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const [sendViaWhatsApp, setSendViaWhatsApp] = useState(true);
  const [uploadedArtworks, setUploadedArtworks] = useState<Record<string, UploadedArtwork>>({});
  const [stagePreviews, setStagePreviews] = useState<Partial<Record<Side, string>>>({});

  const stageRef = useRef<unknown>(null);
  const trRef = useRef<unknown>(null);
  const [stageScale, setStageScale] = useState(1);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  // callback ref: mede o container assim que ele monta (o canvas só renderiza
  // quando o usuário entra na etapa de personalizar)
  const stageContainerRef = (el: HTMLDivElement | null) => {
    if (resizeObserverRef.current) {
      resizeObserverRef.current.disconnect();
      resizeObserverRef.current = null;
    }
    if (!el) return;
    const compute = () => {
      const available = el.clientWidth;
      if (available <= 0) return;
      const next = Math.min(1, available / CANVAS_W);
      setStageScale(next);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    resizeObserverRef.current = ro;
  };

  const selectedProduct = useMemo(
    () => PRODUCTS.find((product) => product.id === selectedProductId) ?? null,
    [selectedProductId],
  );

  const sides = useMemo<Side[]>(() => selectedProduct?.sides ?? DEFAULT_SIDES, [selectedProduct]);
  const unitPrice = selectedProduct?.unitPrice ?? 0;
  const hasOrderApi = Boolean(ORDER_API_URL);
  const activeProductId = selectedProduct?.id ?? "tshirt";

  const totalQty = useMemo(
    () => Object.values(qtyBySize).reduce((sum, value) => sum + Number(value || 0), 0),
    [qtyBySize],
  );

  const totalPrice = totalQty * unitPrice;

  const mockupConfig = PRODUCT_MOCKUPS[activeProductId] ?? PRODUCT_MOCKUPS.tshirt;
  const frontMockupSrc = mockupConfig.front;
  const backMockupSrc = mockupConfig.back ?? mockupConfig.front;
  const frontMaskSrc = mockupConfig.masks?.front;
  const backMaskSrc = mockupConfig.masks?.back;

  const frontBase = useHtmlImage(frontMockupSrc);
  const backBase = useHtmlImage(backMockupSrc);
  const manualFrontMask = useAlphaMaskImage(frontMaskSrc);
  const manualBackMask = useAlphaMaskImage(backMaskSrc);
  const autoFrontMask = useAlphaFromBaseImage(frontBase);
  const autoBackMask = useAlphaFromBaseImage(backBase);

  const frontMask = manualFrontMask ?? autoFrontMask;
  const backMask = manualBackMask ?? autoBackMask;

  const frontMasked = useMaskedBaseImage(frontBase, frontMask);
  const backMasked = useMaskedBaseImage(backBase, backMask);
  const frontTint = useTintedMaskImage(frontBase, frontMask, productColor);
  const backTint = useTintedMaskImage(backBase, backMask, productColor);

  const shirtMasked = side === "front" ? frontMasked : backMasked;
  const tintMasked = side === "front" ? frontTint : backTint;

  const sideItems = designs[side].items;
  const selectedItem = sideItems.find((item) => item.id === selectedId);
  const selectedText = selectedItem?.type === "text" ? selectedItem : null;

  const productPrintProfiles = PRODUCT_PRINT_PROFILES[activeProductId] ?? DEFAULT_PRINT_PROFILES;
  const defaultPrintKey = Object.keys(productPrintProfiles[side])[0] ?? "center";
  const selectedPrintKey = printProfile[side];
  const printKey =
    selectedPrintKey && selectedPrintKey in productPrintProfiles[side]
      ? selectedPrintKey
      : defaultPrintKey;
  const printArea = productPrintProfiles[side][printKey].rect;
  const printOptions = productPrintProfiles[side];

  const resolvePrintProfileBySide = (targetSide: Side) => {
    const sideProfiles = productPrintProfiles[targetSide];
    const fallbackKey = Object.keys(sideProfiles)[0] ?? "center";
    const chosenKey = printProfile[targetSide];
    const profileKey =
      chosenKey && chosenKey in sideProfiles
        ? chosenKey
        : fallbackKey;
    const profile = sideProfiles[profileKey];

    return {
      profileKey,
      label: profile.label,
      rect: profile.rect,
    };
  };

  const currentStepIndex = STEP_ORDER.findIndex((stepItem) => stepItem.id === step);

  const fieldErrors = {
    name: customer.name.trim().length < 2 ? "Informe seu nome." : "",
    whatsapp:
      phoneDigits(customer.whatsapp).length < 10
        ? "Informe o WhatsApp com DDD, ex.: (21) 99999-9999."
        : "",
    email:
      customer.email.trim() && !isValidEmail(customer.email)
        ? "Confira o email, ex.: voce@empresa.com."
        : "",
  };
  const contactIsValid = !fieldErrors.name && !fieldErrors.whatsapp && !fieldErrors.email;

  const canProceedFromStep = (stepId: StepId) => {
    if (stepId === "product") return Boolean(selectedProduct);
    if (stepId === "details") return totalQty > 0;
    if (stepId === "customize") return true;
    if (stepId === "contact") return contactIsValid;
    return false;
  };

  const canOpenStep = (stepId: StepId) => {
    const targetIndex = STEP_ORDER.findIndex((stepItem) => stepItem.id === stepId);

    if (targetIndex <= currentStepIndex) return true;

    for (let index = 0; index < targetIndex; index += 1) {
      if (!canProceedFromStep(STEP_ORDER[index].id)) return false;
    }

    return true;
  };

  const captureCustomizePreviews = async (): Promise<Partial<Record<Side, string>>> => {
    const stage = stageRef.current as StageRefShape | null;
    if (!stage || !stage.toDataURL) return {};

    const previews: Partial<Record<Side, string>> = {};
    const originalSide = side;
    const sidesToCapture = selectedProduct?.sides ?? DEFAULT_SIDES;

    setSelectedId(null);
    setIsCapturing(true);

    for (const sideName of sidesToCapture) {
      setSide(sideName);
      await waitForNextPaint();

      const activeStage = stageRef.current as StageRefShape | null;
      if (activeStage?.toDataURL) {
        // pixelRatio compensa o escalonamento responsivo para que o preview
        // capturado seja sempre ~1800x1800 (independente do tamanho do canvas em tela)
        const preview = stageToJpegDataUrl(activeStage, 2 / Math.max(stageScale, 0.0001));
        if (preview) previews[sideName] = preview;
      }
    }

    setIsCapturing(false);
    setSide(originalSide);
    await waitForNextPaint();

    return previews;
  };

  const goNext = async () => {
    if (!canProceedFromStep(step)) return;

    if (step === "customize") {
      const previews = await captureCustomizePreviews();
      if (Object.keys(previews).length > 0) {
        setStagePreviews(previews);
      }
    }

    const next = STEP_ORDER[currentStepIndex + 1];
    if (next) {
      setStep(next.id);
      if (selectedProductId && isProductCategory(selectedProductId)) {
        if (next.id === "customize") {
          trackBeginCustomize(selectedProductId);
        } else if (next.id === "contact") {
          trackBeginCheckout(selectedProductId, totalQty);
        }
      }
    }
  };

  const goBack = () => {
    const prev = STEP_ORDER[currentStepIndex - 1];
    if (prev) setStep(prev.id);
  };

  // Acorda o servidor (Cloud Run desliga quando ocioso e leva ~4s para ligar)
  // enquanto o cliente monta o pedido, para o envio final ser instantâneo.
  useEffect(() => {
    if (!hasOrderApi || (step !== "product" && step !== "contact")) return;
    const healthUrl = ORDER_API_URL.replace(/\/orders\/?$/, "/health");
    fetch(healthUrl, { method: "GET", cache: "no-store" }).catch(() => undefined);
  }, [step, hasOrderApi]);

  useEffect(() => {
    if (contactIsValid) setFormError("");
  }, [contactIsValid]);

  // Textos ainda na cor padrão (preto/branco) acompanham a cor da peça, para
  // não ficarem ilegíveis quando o cliente troca a cor depois de escrever.
  useEffect(() => {
    const target = isDarkColor(productColor) ? "#FFFFFF" : "#111111";
    const isDefaultFill = (fill: string) => ["#ffffff", "#111111"].includes(fill.toLowerCase());
    setDesigns((previous) => {
      let changed = false;
      const next = { ...previous };
      (Object.keys(previous) as Side[]).forEach((sideName) => {
        next[sideName] = {
          items: previous[sideName].items.map((item) => {
            if (item.type === "text" && isDefaultFill(item.fill) && item.fill !== target) {
              changed = true;
              return { ...item, fill: target };
            }
            return item;
          }),
        };
      });
      return changed ? next : previous;
    });
  }, [productColor]);

  // A cada troca de etapa: leva o topo do assistente para a tela (antes o
  // cliente caía no FAQ ou com o título escondido sob o menu) e foca o título.
  useEffect(() => {
    if (!hasNavigatedRef.current) {
      hasNavigatedRef.current = true;
      return;
    }
    const root = wizardRef.current;
    if (root) {
      const top = root.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.4) {
        root.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step, submittedOrder]);

  useEffect(() => {
    if (!selectedProduct) return;

    setUploadedArtworks((previous) => {
      Object.values(previous).forEach((artwork) => {
        if (artwork.objectUrl) URL.revokeObjectURL(artwork.objectUrl);
      });
      return {};
    });
    setStagePreviews({});
    setQtyBySize(createQtyMap(selectedProduct.sizes));
    setSide(selectedProduct.sides[0] ?? "front");
    setPrintProfile({ front: "center", back: "center" });
    setDesigns({ front: { items: [] }, back: { items: [] } });
    setSelectedId(null);
    setProductColor("#ffffff");
    setEditorError("");
    setArtworkWarning("");
    setFormError("");
    setSendViaWhatsApp(true);
    // Ao selecionar/trocar produto, avança automaticamente para detalhes
    setStep("details");
  }, [selectedProduct]);

  useEffect(() => {
    if (!sides.includes(side)) {
      setSide(sides[0] ?? "front");
    }
  }, [sides, side]);

  useEffect(() => {
    const stage = stageRef.current as StageRefShape | null;
    const transformer = trRef.current as TransformerRefShape | null;
    if (!stage || !transformer) return;

    const node = selectedId ? stage.findOne(`#${selectedId}`) : null;
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [selectedId, side, sideItems.length]);

  const updateItem = (id: string, patch: Partial<DesignItem>) => {
    setDesigns((previous) => ({
      ...previous,
      [side]: {
        items: previous[side].items.map((item) =>
          item.id === id ? ({ ...item, ...patch } as DesignItem) : item,
        ),
      },
    }));
  };

  const addText = () => {
    const id = `txt_${Date.now()}`;
    const newItem: TextDesignItem = {
      id,
      type: "text",
      text: "Sua marca",
      x: printArea.x + 10,
      // abaixo da arte já existente, para não nascer em cima do logo
      y: printArea.y + (sideItems.length > 0 ? printArea.h * 0.68 : printArea.h * 0.4),
      width: Math.max(60, printArea.w - 20),
      fontSize: Math.min(36, Math.round(printArea.w / 7)),
      // texto claro em peça escura e vice-versa (antes nascia preto no marinho)
      fill: isDarkColor(productColor) ? "#FFFFFF" : "#111111",
      align: "center",
      rotation: 0,
      fontFamily: FONT_OPTIONS[0],
    };

    setDesigns((previous) => ({
      ...previous,
      [side]: {
        items: [...previous[side].items, newItem],
      },
    }));

    setSelectedId(id);
  };

  const removeSelectedById = (targetId: string) => {
    setDesigns((previous) => ({
      ...previous,
      [side]: {
        items: previous[side].items.filter((item) => item.id !== targetId),
      },
    }));

    setUploadedArtworks((previous) => {
      const artwork = previous[targetId];
      if (artwork?.objectUrl) {
        URL.revokeObjectURL(artwork.objectUrl);
      }

      const next = { ...previous };
      delete next[targetId];
      return next;
    });

    if (uploadedArtworks[targetId]) setArtworkWarning("");
    setSelectedId(null);
  };

  const removeSelected = () => {
    if (selectedId) removeSelectedById(selectedId);
  };

  const onUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await addArtworkFile(file);
  };

  const addArtworkFile = async (file: File) => {
    if (!file.type.startsWith("image/") && !/\.svg$/i.test(file.name)) {
      setEditorError("Envie uma imagem (PNG, JPG ou SVG).");
      return;
    }

    const uploadSide = side;
    const src = URL.createObjectURL(file);
    const dataUrl = await readFileAsDataUrl(file).catch(() => "");
    const id = `img_${Date.now()}`;

    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.src = src;

    image.onload = () => {
      const maxWidth = printArea.w * 0.85;
      const maxHeight = printArea.h * 0.55;
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);

      const newItem: ImageDesignItem = {
        id,
        type: "image",
        src,
        x: printArea.x + (printArea.w - image.width * scale) / 2,
        y: printArea.y + 30,
        width: image.width * scale,
        height: image.height * scale,
        rotation: 0,
      };

      setDesigns((previous) => ({
        ...previous,
        [uploadSide]: {
          items: [...previous[uploadSide].items, newItem],
        },
      }));

      setUploadedArtworks((previous) => ({
        ...previous,
        [id]: {
          id,
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          dataUrl,
          objectUrl: src,
          side: uploadSide,
          addedAt: new Date().toISOString(),
        },
      }));

      setSelectedId(id);
      setEditorError("");
      setArtworkWarning(
        file.type !== "image/svg+xml" && hasOpaqueBackground(image)
          ? "Sua imagem tem fundo. Se quiser estampar só o desenho, envie um PNG sem fundo — ou explique nas observações que nossa equipe ajusta."
          : "",
      );
    };

    image.onerror = () => {
      URL.revokeObjectURL(src);
      setEditorError("Não conseguimos abrir essa imagem. Tente outro arquivo PNG, JPG ou SVG.");
    };
  };

  const clampDrag = (node: CanvasNode) => {
    const box = node.getClientRect({ skipStroke: true, skipShadow: true });
    const dx = node.x() - box.x;
    const dy = node.y() - box.y;

    const minX = printArea.x + dx;
    const minY = printArea.y + dy;
    const maxX = printArea.x + printArea.w - box.width + dx;
    const maxY = printArea.y + printArea.h - box.height + dy;

    node.x(clamp(node.x(), minX, maxX));
    node.y(clamp(node.y(), minY, maxY));
    const transformer = trRef.current as TransformerRefShape | null;
    transformer?.getLayer()?.batchDraw();
  };

  const MAX_QTY_PER_SIZE = 9999;

  const changeQty = (size: string, delta: number) => {
    setQtyBySize((previous) => ({
      ...previous,
      [size]: Math.min(MAX_QTY_PER_SIZE, Math.max(0, (previous[size] ?? 0) + delta)),
    }));
  };

  // Quantidade digitável: pedidos de 50-200 peças não dependem mais de cliques no "+".
  const setQty = (size: string, raw: string) => {
    const parsed = Number.parseInt(raw.replace(/\D/g, ""), 10);
    setQtyBySize((previous) => ({
      ...previous,
      [size]: Number.isFinite(parsed) ? Math.min(MAX_QTY_PER_SIZE, Math.max(0, parsed)) : 0,
    }));
  };

  const filledSizes = selectedProduct
    ? selectedProduct.sizes
        .map((size) => ({ size, value: qtyBySize[size] ?? 0 }))
        .filter((item) => item.value > 0)
    : [];

  const buildOrderPayload = (orderCode: string): OrderApiPayload | null => {
    if (!selectedProduct) return null;

    const frontProfile = resolvePrintProfileBySide("front");
    const backProfile = resolvePrintProfileBySide("back");
    const artworks = Object.values(uploadedArtworks).map(({ objectUrl: _discardedObjectUrl, ...asset }) => asset);

    return {
      orderCode,
      submittedAt: new Date().toISOString(),
      source: "personalizador-online",
      product: {
        id: selectedProduct.id,
        name: selectedProduct.name,
        unitPrice,
        colorHex: productColor,
      },
      quantities: qtyBySize,
      totals: {
        totalQty,
        totalPrice,
      },
      shipping: {
        freight: "to_be_calculated",
        note: "Frete calculado separadamente após validação do pedido.",
      },
      customization: {
        sideProfiles: {
          front: frontProfile.profileKey,
          back: backProfile.profileKey,
        },
        sidePrintAreas: {
          front: { label: frontProfile.label, rect: frontProfile.rect },
          back: { label: backProfile.label, rect: backProfile.rect },
        },
        sideItemsCount: {
          front: designs.front.items.length,
          back: designs.back.items.length,
        },
        sideItems: {
          front: designs.front.items,
          back: designs.back.items,
        },
        stage: { width: CANVAS_W, height: CANVAS_H },
        mockups: {
          front: frontMockupSrc,
          back: backMockupSrc,
        },
        previews: stagePreviews,
      },
      assets: {
        artworks,
      },
      requestedOutputs: {
        package: "zip",
        documents: [
          "pdf_front_page",
          "pdf_back_page",
          "pdf_print_positions",
          "order_spec_json",
          "artwork_originals",
        ],
      },
      customer: {
        name: customer.name.trim(),
        company: customer.company.trim(),
        whatsapp: customer.whatsapp.trim(),
        email: customer.email.trim(),
        city: customer.city.trim(),
        deadline: customer.deadline,
        notes: customer.notes.trim(),
      },
    };
  };

  // Se o servidor falhar, guarda um resumo (sem imagens) no navegador do cliente,
  // em vez de baixar um .json no computador dele como antes.
  const keepLocalOrderSummary = (payload: OrderApiPayload) => {
    try {
      const { assets: _assets, customization, ...summary } = payload;
      const light = { ...summary, customization: { sideProfiles: customization.sideProfiles } };
      const key = "barretos-pedidos-pendentes";
      const list = JSON.parse(window.localStorage.getItem(key) || "[]");
      list.push(light);
      window.localStorage.setItem(key, JSON.stringify(list.slice(-10)));
    } catch {
      // armazenamento indisponível: o pedido segue pelo WhatsApp
    }
  };

  const formatDeadline = (value: string) => {
    if (!value) return "";
    const [y, m, d] = value.split("-");
    return d && m && y ? `${d}/${m}/${y}` : value;
  };

  const submitOrderToApi = async (payload: OrderApiPayload): Promise<OrderApiResult> => {
    if (!hasOrderApi) return { ok: false, skipped: true };

    try {
      // (Sem health check antes: era uma ida-e-volta extra a cada pedido.)
      const response = await fetch(ORDER_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const rawText = await response.text();
      let body: OrderApiResponse = {};

      if (rawText) {
        try {
          body = JSON.parse(rawText) as OrderApiResponse;
        } catch {
          body = {};
        }
      }

      if (!response.ok) {
        return {
          ok: false,
          error: `http_${response.status}${body.message ? `: ${body.message}` : ""}`,
        };
      }

      return {
        ok: true,
        orderId: body.orderId || body.id || body.reference,
        message: body.message || (body.drive?.uploaded ? "Pedido salvo e enviado ao Google Drive." : "Pedido salvo no backend."),
      };
    } catch (error) {
      // Detalhe técnico só para o analytics (trackLeadError); o cliente vê uma mensagem humana.
      return {
        ok: false,
        error: error instanceof Error ? `network: ${error.message}` : "network_error",
      };
    }
  };

  const buildWhatsAppMessage = (orderCode: string) => {
    if (!selectedProduct) return "";

    const qtyLines =
      filledSizes.map((item) => `${item.size}: ${item.value}`).join("\n") ||
      "Nenhuma quantidade escolhida";

    const sideLine = (target: Side) => {
      const count = designs[target].items.length;
      if (count === 0) return `- ${SIDE_LABEL[target]}: sem estampa`;
      return `- ${SIDE_LABEL[target]}: ${count} elemento(s) — ${resolvePrintProfileBySide(target).label}`;
    };
    const optional = (label: string, value: string) => (value ? `${label}: ${value}\n` : "");

    return (
      `Olá! Vim pelo Personalizador Online da BARRETO'S e quero fechar meu pedido.\n\n` +
      `Código do pedido: ${orderCode}\n` +
      `Produto: ${selectedProduct.name}\n` +
      `Cor: ${colorLabel(productColor)}\n` +
      `Quantidade por tamanho:\n${qtyLines}\n` +
      `Total: ${totalQty} peça(s)\n` +
      `Valor unitário de referência: ${money(unitPrice)}\n` +
      `Total estimado (sem frete): ${money(totalPrice)}\n\n` +
      `Estampa:\n${sideLine("front")}\n${sideLine("back")}\n\n` +
      `Dados do cliente:\n` +
      `Nome: ${customer.name.trim()}\n` +
      optional("Empresa/escola", customer.company.trim()) +
      `WhatsApp: ${customer.whatsapp.trim()}\n` +
      optional("Email", customer.email.trim()) +
      optional("Cidade", customer.city.trim()) +
      optional("Prazo desejado", formatDeadline(customer.deadline)) +
      optional("Observações", customer.notes.trim()) +
      `\nOrigem: Personalizador Online`
    );
  };

  const handleSubmitOrder = async () => {
    if (!selectedProduct) {
      setFormError("Escolha um produto para continuar.");
      return;
    }

    if (isSubmitting || submittedOrder) return;

    if (!contactIsValid) {
      setTouched({ name: true, whatsapp: true, email: true });
      setFormError("Confira os campos destacados para enviar o pedido.");
      return;
    }

    setIsSubmitting(true);
    setFormError("");

    // Pré-abre janela do WhatsApp AGORA (dentro do clique) para escapar do popup blocker,
    // com uma tela de "salvando" no lugar da página em branco.
    const shouldOpenWhatsAppNow = !hasOrderApi || sendViaWhatsApp;
    const whatsappWindow = shouldOpenWhatsAppNow ? window.open("", "_blank") : null;
    if (whatsappWindow) writeWhatsAppWaitingPage(whatsappWindow);

    let whatsappOpened = false;
    const openWhatsAppForOrder = (win: Window | null, orderCode: string) => {
      if (whatsappOpened || !selectedProduct) return;
      whatsappOpened = true;
      const message = buildWhatsAppMessage(orderCode);
      const whatsappUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
      trackWhatsAppClick(selectedProduct.name, "Personalize", "order-submit");

      if (win && !win.closed) {
        // Usa a janela pré-aberta (não é bloqueada por popup blocker)
        win.location.href = whatsappUrl;
      } else {
        // Fallback: tenta abrir agora mesmo
        window.open(whatsappUrl, "_blank", "noopener,noreferrer");
      }
    };

    const localOrderCode = generateOrderCode();
    let apiResult: OrderApiResult = { ok: false, skipped: true };
    const payload = buildOrderPayload(localOrderCode);

    // O código do pedido é gerado aqui no navegador, então o WhatsApp não depende
    // do backend. Esperamos a confirmação no máximo WHATSAPP_MAX_WAIT_MS; se a
    // conexão estiver lenta, o WhatsApp abre e o envio continua nesta aba.
    const apiPromise = payload && hasOrderApi ? submitOrderToApi(payload) : null;
    if (apiPromise && shouldOpenWhatsAppNow) {
      const settledInTime = await Promise.race([
        apiPromise.then(() => true),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), WHATSAPP_MAX_WAIT_MS)),
      ]);
      if (!settledInTime && selectedProduct) {
        openWhatsAppForOrder(whatsappWindow, localOrderCode);
      }
    }

    if (payload && apiPromise) {
      apiResult = await apiPromise;

      if (apiResult.ok) {
        if (selectedProductId && isProductCategory(selectedProductId)) {
          trackGenerateLead({
            category: selectedProductId,
            quantity: totalQty,
            email: customer.email || undefined,
            phone: customer.whatsapp || undefined,
            name: customer.name || undefined,
          });
        }
      } else {
        if (selectedProductId && isProductCategory(selectedProductId)) {
          trackLeadError(selectedProductId, apiResult.error || "backend_failure");
        }
        keepLocalOrderSummary(payload);
      }
    }

    const shouldOpenWhatsApp = !hasOrderApi || sendViaWhatsApp;
    const finalOrderCode = apiResult.orderId || payload?.orderCode || localOrderCode;

    if (shouldOpenWhatsApp) {
      openWhatsAppForOrder(whatsappWindow, finalOrderCode);
    } else if (whatsappWindow && !whatsappWindow.closed) {
      // Fecha janela pré-aberta que não foi usada
      whatsappWindow.close();
    }

    setSubmittedOrder({
      code: finalOrderCode,
      whatsappUrl: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
        buildWhatsAppMessage(finalOrderCode),
      )}`,
      saved: apiResult.ok || !hasOrderApi,
    });
    setIsSubmitting(false);
  };

  const startNewOrder = () => {
    setSubmittedOrder(null);
    setSelectedProductId("");
    setQtyBySize({});
    setDesigns({ front: { items: [] }, back: { items: [] } });
    setStagePreviews({});
    setProductColor("#ffffff");
    setCustomer((previous) => ({ ...previous, deadline: "", notes: "" }));
    setTouched({});
    setStep("product");
  };

  const showError = (field: keyof typeof fieldErrors) =>
    touched[field] && fieldErrors[field] ? fieldErrors[field] : "";
  const markTouched = (field: string) => setTouched((previous) => ({ ...previous, [field]: true }));
  // As alças do Transformer não acompanham a escala do canvas: maiores só em telas de toque.
  const anchorSize = isCoarsePointer ? 18 : 10;
  const showPrintArea = !isCapturing && (Boolean(selectedId) || sideItems.length === 0);
  const sideArtworks = Object.values(uploadedArtworks).filter((artwork) => artwork.side === side);
  const todayIso = new Date().toISOString().slice(0, 10);
  const hasWorkInProgress =
    totalQty > 0 || designs.front.items.length > 0 || designs.back.items.length > 0;

  const previewThumbs = (
    <div className="grid grid-cols-2 gap-2">
      {sides.map((sideName) => (
        <figure key={sideName} className="space-y-1">
          <div className="aspect-square overflow-hidden rounded-lg bg-[#F3ECE3]">
            {stagePreviews[sideName] ? (
              <img
                src={stagePreviews[sideName]}
                alt={`Prévia ${SIDE_LABEL[sideName].toLowerCase()} do pedido`}
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex h-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
                Sem prévia
              </div>
            )}
          </div>
          <figcaption className="text-center text-xs text-muted-foreground">{SIDE_LABEL[sideName]}</figcaption>
        </figure>
      ))}
    </div>
  );

  return (
    <div
      ref={wizardRef}
      className="scroll-mt-28 bg-card rounded-2xl border border-border overflow-clip"
      style={{ boxShadow: "var(--shadow-xl)" }}
    >
      {!submittedOrder && (
        <nav aria-label="Etapas do pedido" className="border-b border-border px-4 py-4 md:px-8">
          <ol className="flex items-center">
            {STEP_ORDER.map((stepItem, index) => {
              const isCurrent = stepItem.id === step;
              const isDone = index < currentStepIndex;
              const canClick = canOpenStep(stepItem.id) && !isCurrent;

              return (
                <li key={stepItem.id} className={`flex items-center ${index < STEP_ORDER.length - 1 ? "flex-1" : ""}`}>
                  <button
                    type="button"
                    onClick={() => canClick && setStep(stepItem.id)}
                    disabled={!canClick && !isCurrent}
                    aria-current={isCurrent ? "step" : undefined}
                    className="group flex min-h-11 items-center gap-2 rounded-full pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                  >
                    <span
                      className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums transition-colors ${
                        isCurrent
                          ? "bg-primary text-primary-foreground"
                          : isDone
                            ? "bg-secondary text-secondary-foreground"
                            : "border border-border bg-background text-muted-foreground"
                      }`}
                    >
                      {isDone ? <Check className="h-4 w-4" aria-hidden /> : index + 1}
                    </span>
                    <span
                      className={`text-sm font-semibold ${
                        isCurrent ? "text-foreground" : "text-muted-foreground group-enabled:group-hover:text-foreground"
                      } ${isCurrent ? "" : "hidden sm:inline"}`}
                    >
                      <span className="sm:hidden">{stepItem.shortLabel}</span>
                      <span className="hidden sm:inline">{stepItem.label}</span>
                    </span>
                  </button>
                  {index < STEP_ORDER.length - 1 && (
                    <span
                      aria-hidden
                      className={`mx-2 h-px flex-1 ${index < currentStepIndex ? "bg-secondary" : "bg-border"}`}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}

      <div className="p-5 md:p-8 space-y-6">
        {submittedOrder && (
          <section className="mx-auto max-w-2xl space-y-6 text-center animate-in fade-in slide-in-from-bottom-2 duration-500 motion-reduce:animate-none">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#0E7A3E] text-white">
              <Check className="h-7 w-7" aria-hidden />
            </div>
            <div className="space-y-2">
              <h3 ref={stepHeadingRef} tabIndex={-1} className="text-2xl md:text-3xl font-bold text-foreground outline-none">
                Pedido enviado!
              </h3>
              <p className="text-muted-foreground">
                Código <strong className="font-bold tabular-nums text-foreground">{submittedOrder.code}</strong>
                {submittedOrder.saved
                  ? " — a arte e os detalhes já chegaram na nossa equipe."
                  : " — os detalhes seguiram pelo WhatsApp. Se a conversa não abriu, use o botão abaixo."}
              </p>
            </div>

            {Object.keys(stagePreviews).length > 0 && <div className="mx-auto max-w-sm">{previewThumbs}</div>}

            <ol className="grid gap-3 text-left sm:grid-cols-3" aria-label="Próximos passos">
              {[
                { title: "Prova digital", text: "Enviamos o mockup da sua arte no WhatsApp, sem custo." },
                { title: "Aprovação", text: "Você confirma arte, tamanhos e valor final com o frete." },
                { title: "Produção", text: `Fabricamos no Rio, ${LEAD_TIME_COPY}.` },
              ].map((item, index) => (
                <li key={item.title} className="rounded-xl bg-muted/50 p-4">
                  <p className="text-sm font-bold text-foreground">
                    <span className="tabular-nums text-secondary">{index + 1}.</span> {item.title}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.text}</p>
                </li>
              ))}
            </ol>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-center">
              <Button type="button" variant="outline" onClick={startNewOrder} className="min-h-11 gap-2">
                <RotateCcw className="h-4 w-4" aria-hidden />
                Fazer outro pedido
              </Button>
              <Button asChild variant="whatsapp" className="min-h-11 gap-2">
                <a
                  href={submittedOrder.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => selectedProduct && trackWhatsAppClick(selectedProduct.name, "Personalize", "order-reopen")}
                >
                  <MessageCircle className="h-4 w-4" aria-hidden />
                  Abrir a conversa no WhatsApp
                </a>
              </Button>
            </div>
          </section>
        )}

        {!submittedOrder && step === "product" && (
          <section className="space-y-5">
            <div>
              <h3 ref={stepHeadingRef} tabIndex={-1} className="text-xl md:text-2xl font-bold text-foreground outline-none">
                Qual peça vamos personalizar?
              </h3>
              <p className="text-sm text-muted-foreground">
                Preços de referência por peça. O valor final vem na prova digital, com o frete.
              </p>
              {selectedProduct && hasWorkInProgress && (
                <p className="mt-2 flex items-start gap-2 text-sm text-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-secondary" aria-hidden />
                  Trocar de peça recomeça as quantidades e a arte.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {PRODUCTS.map((product) => {
                const selected = selectedProductId === product.id;
                return (
                  <button
                    key={product.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      if (selected) {
                        setStep("details");
                        return;
                      }
                      setSelectedProductId(product.id);
                      setStep("details");
                      if (isProductCategory(product.id)) {
                        trackViewItem(product.id);
                      }
                    }}
                    className={`group flex h-full flex-col rounded-xl border-2 bg-background p-2 text-left transition-[border-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected ? "border-secondary shadow-md" : "border-transparent hover:border-border"
                    }`}
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-lg bg-white">
                      <img
                        src={getProductImage(product.catalogImageId)}
                        alt=""
                        className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
                        loading="lazy"
                      />
                    </div>
                    <div className="flex flex-1 flex-col gap-0.5 px-1 pt-3 pb-1">
                      <p className="font-semibold text-foreground">{product.name}</p>
                      <p className="text-xs text-muted-foreground">{product.subtitle}</p>
                      <p className="mt-auto pt-2 text-sm text-foreground">
                        <span className="text-muted-foreground">a partir de </span>
                        <strong className="tabular-nums">{money(product.unitPrice)}</strong>
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {!submittedOrder && step === "details" && selectedProduct && (
          <section className="space-y-5">
            <div>
              <h3 ref={stepHeadingRef} tabIndex={-1} className="text-xl md:text-2xl font-bold text-foreground outline-none">
                Quantas peças de {selectedProduct.name.toLowerCase()}?
              </h3>
              <p className="text-sm text-muted-foreground">
                Digite a quantidade de cada tamanho. Sem pedido mínimo.
              </p>
            </div>

            <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-6">
              <ul className="divide-y divide-border rounded-xl border border-border">
                {selectedProduct.sizes.map((size) => {
                  const value = qtyBySize[size] ?? 0;
                  const sizeName = size === "UN" ? "Tamanho único" : `Tamanho ${size}`;
                  return (
                    <li key={size} className="flex items-center justify-between gap-3 px-4 py-3">
                      <label htmlFor={`qty-${size}`} className="font-semibold text-foreground">
                        {size === "UN" ? "Tamanho único" : size}
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Diminuir ${sizeName}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg text-foreground hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => changeQty(size, -1)}
                          disabled={value === 0}
                        >
                          <Minus className="h-4 w-4" aria-hidden />
                        </button>
                        <input
                          id={`qty-${size}`}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          autoComplete="off"
                          value={value === 0 ? "" : String(value)}
                          placeholder="0"
                          onChange={(event) => setQty(size, event.target.value)}
                          onFocus={(event) => event.target.select()}
                          className="h-11 w-20 rounded-lg border border-border bg-background text-center text-base font-bold tabular-nums text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <button
                          type="button"
                          aria-label={`Aumentar ${sizeName}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => changeQty(size, 1)}
                        >
                          <Plus className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <aside className="space-y-3 rounded-xl bg-muted/50 p-5 lg:self-start" aria-live="polite">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Peças</span>
                  <span className="font-semibold tabular-nums text-foreground">{totalQty}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Preço de referência</span>
                  <span className="font-semibold tabular-nums text-foreground">{money(unitPrice)} / peça</span>
                </div>
                <div className="flex items-baseline justify-between border-t border-border pt-3">
                  <span className="font-semibold text-foreground">Total estimado</span>
                  <span className="text-xl font-bold tabular-nums text-foreground">{money(totalPrice)}</span>
                </div>
                <p className="text-xs text-muted-foreground">Sem frete. Valor final confirmado na prova digital.</p>
              </aside>
            </div>
          </section>
        )}

        {!submittedOrder && step === "customize" && selectedProduct && (
          <section className="space-y-5">
            <div>
              <h3 ref={stepHeadingRef} tabIndex={-1} className="text-xl md:text-2xl font-bold text-foreground outline-none">
                Monte a arte
              </h3>
              <p className="text-sm text-muted-foreground">
                Envie seu logo, escreva um texto e posicione na peça. Nossa equipe revisa tudo antes de produzir.
              </p>
            </div>

            <div className="grid xl:grid-cols-[340px_1fr] gap-6">
              <div className="order-first xl:order-last min-w-0 space-y-3">
                {sides.length > 1 && (
                  <div role="group" aria-label="Lado da peça" className="inline-flex rounded-full bg-muted p-1">
                    {sides.map((sideName) => (
                      <button
                        key={sideName}
                        type="button"
                        aria-pressed={side === sideName}
                        onClick={() => {
                          setSelectedId(null);
                          setSide(sideName);
                        }}
                        className={`min-h-10 rounded-full px-5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          side === sideName ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {SIDE_LABEL[sideName]}
                        {designs[sideName].items.length > 0 && (
                          <span className="ml-1.5 tabular-nums text-secondary">· {designs[sideName].items.length}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <div
                  ref={stageContainerRef}
                  className="mx-auto w-full max-w-[min(100%,calc(100svh-260px))] overflow-hidden rounded-2xl bg-[#F3ECE3] touch-none"
                >
                  <Stage
                    width={CANVAS_W * stageScale}
                    height={CANVAS_H * stageScale}
                    scaleX={stageScale}
                    scaleY={stageScale}
                    ref={stageRef}
                    onMouseDown={(event) => {
                      const clickedOnEmpty = event.target === event.target.getStage();
                      if (clickedOnEmpty) setSelectedId(null);
                    }}
                    onTouchStart={(event) => {
                      const clickedOnEmpty = event.target === event.target.getStage();
                      if (clickedOnEmpty) setSelectedId(null);
                    }}
                  >
                    <Layer>
                      <Rect x={0} y={0} width={CANVAS_W} height={CANVAS_H} fill="#F3ECE3" />

                      {shirtMasked && tintMasked && (() => {
                        const targetWidth = CANVAS_W * 0.78;
                        const baseScale = targetWidth / shirtMasked.width;
                        const scale = baseScale * (mockupConfig.editorScale ?? 1);

                        const width = shirtMasked.width * scale;
                        const height = shirtMasked.height * scale;
                        const x = (CANVAS_W - width) / 2;
                        const y = (CANVAS_H - height) / 2 - 10;

                        return (
                          <>
                            <KonvaImage
                              image={shirtMasked}
                              x={x}
                              y={y}
                              width={width}
                              height={height}
                              listening={false}
                              shadowColor="#5b4a3a"
                              shadowBlur={40}
                              shadowOffsetY={18}
                              shadowOpacity={0.18}
                            />
                            <KonvaImage
                              image={tintMasked}
                              x={x}
                              y={y}
                              width={width}
                              height={height}
                              opacity={0.95}
                              globalCompositeOperation="multiply"
                              listening={false}
                            />
                          </>
                        );
                      })()}

                      {showPrintArea && (
                        <Rect
                          x={printArea.x}
                          y={printArea.y}
                          width={printArea.w}
                          height={printArea.h}
                          stroke={isDarkColor(productColor) ? "rgba(255,255,255,0.6)" : "rgba(15,23,42,0.5)"}
                          strokeWidth={2}
                          dash={[10, 8]}
                          listening={false}
                        />
                      )}
                    </Layer>

                    <Layer>
                      <Group
                        clipX={printArea.x}
                        clipY={printArea.y}
                        clipWidth={printArea.w}
                        clipHeight={printArea.h}
                      >
                        {sideItems.map((item) => {
                          if (item.type === "text") {
                            return (
                              <Text
                                key={item.id}
                                id={item.id}
                                text={item.text}
                                x={item.x}
                                y={item.y}
                                width={item.width}
                                fontSize={item.fontSize}
                                fill={item.fill}
                                align={item.align}
                                fontFamily={item.fontFamily}
                                rotation={item.rotation}
                                draggable
                                onClick={() => setSelectedId(item.id)}
                                onTap={() => setSelectedId(item.id)}
                                onDragMove={(event) => clampDrag(event.target)}
                                onDragEnd={(event) =>
                                  updateItem(item.id, { x: event.target.x(), y: event.target.y() })
                                }
                                onTransformEnd={(event) => {
                                  const node = event.target as CanvasNode;
                                  const scaleX = node.scaleX();
                                  const scaleY = node.scaleY();
                                  const width = Math.max(70, node.width() * scaleX);
                                  const fontSize = Math.max(12, item.fontSize * scaleY);

                                  node.scaleX(1);
                                  node.scaleY(1);

                                  updateItem(item.id, {
                                    x: node.x(),
                                    y: node.y(),
                                    rotation: node.rotation(),
                                    width,
                                    fontSize,
                                  });

                                  clampDrag(node);
                                }}
                              />
                            );
                          }

                          return (
                            <CanvasImageItem
                              key={item.id}
                              item={item}
                              onSelect={setSelectedId}
                              onUpdate={updateItem}
                              onClamp={clampDrag}
                            />
                          );
                        })}
                      </Group>

                      <Transformer
                        ref={trRef}
                        rotateEnabled
                        keepRatio={false}
                        anchorSize={anchorSize}
                        anchorCornerRadius={anchorSize}
                        anchorStroke="#217BAE"
                        borderStroke="#217BAE"
                        rotateAnchorOffset={anchorSize * 2.5}
                        enabledAnchors={[
                          "top-left",
                          "top-right",
                          "bottom-left",
                          "bottom-right",
                          "middle-left",
                          "middle-right",
                          "top-center",
                          "bottom-center",
                        ]}
                        boundBoxFunc={(oldBox, newBox) => {
                          if (newBox.width < 20 || newBox.height < 20) return oldBox;
                          return newBox;
                        }}
                      />
                    </Layer>
                  </Stage>
                </div>

                <p className="text-center text-xs text-muted-foreground">
                  {sideItems.length === 0
                    ? `A área tracejada é onde a estampa cabe (${printOptions[printKey].label.toLowerCase()}).`
                    : "Toque ou clique na arte para mover, girar e redimensionar."}
                </p>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-foreground">Cor da peça</h4>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Cor da peça">
                    {STOCK_COLORS.map((c) => {
                      const active = productColor.toLowerCase() === c.hex.toLowerCase();
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setProductColor(c.hex)}
                          title={c.name}
                          aria-label={c.name}
                          aria-pressed={active}
                          className={`h-10 w-10 rounded-full border border-black/10 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                            active ? "ring-2 ring-secondary ring-offset-2 ring-offset-card" : ""
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      );
                    })}
                    <label
                      title="Outra cor"
                      className={`relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-dashed border-muted-foreground/60 focus-within:ring-2 focus-within:ring-ring ${
                        STOCK_COLORS.some((c) => c.hex.toLowerCase() === productColor.toLowerCase())
                          ? ""
                          : "ring-2 ring-secondary ring-offset-2 ring-offset-card"
                      }`}
                      style={
                        STOCK_COLORS.some((c) => c.hex.toLowerCase() === productColor.toLowerCase())
                          ? undefined
                          : { backgroundColor: productColor }
                      }
                    >
                      <Plus className="h-4 w-4 text-muted-foreground" aria-hidden />
                      <span className="sr-only">Outra cor</span>
                      <input
                        type="color"
                        value={productColor}
                        onChange={(event) => setProductColor(event.target.value)}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                  </div>
                  <p className="text-sm text-foreground">{colorLabel(productColor)}</p>
                  {!STOCK_COLORS.some((c) => c.hex.toLowerCase() === productColor.toLowerCase()) && (
                    <p className="rounded-lg bg-brand-yellow/20 px-3 py-2 text-xs leading-snug text-foreground">
                      Cores fora da pronta-entrega exigem pedido mínimo de {CUSTOM_COLOR_MIN_QTY} peças (tingimento sob medida).
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-foreground">
                    Arte — {SIDE_LABEL[side].toLowerCase()}
                  </h4>
                  <label
                    onDragOver={(event) => {
                      event.preventDefault();
                      setIsDraggingFile(true);
                    }}
                    onDragLeave={() => setIsDraggingFile(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setIsDraggingFile(false);
                      const file = event.dataTransfer.files?.[0];
                      if (file) void addArtworkFile(file);
                    }}
                    className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors focus-within:ring-2 focus-within:ring-ring ${
                      isDraggingFile ? "border-secondary bg-secondary/10" : "border-border hover:border-secondary/60 hover:bg-muted/40"
                    }`}
                  >
                    <ImagePlus className="h-6 w-6 text-secondary" aria-hidden />
                    <span className="text-sm font-semibold text-foreground">Enviar logo ou imagem</span>
                    <span className="text-xs text-muted-foreground">PNG sem fundo, SVG ou JPG · arraste ou clique</span>
                    <input
                      type="file"
                      accept="image/*,.svg"
                      onChange={onUpload}
                      className="sr-only"
                      aria-label="Enviar logo ou imagem"
                    />
                  </label>

                  {sideArtworks.length > 0 && (
                    <ul className="space-y-1">
                      {sideArtworks.map((artwork) => (
                        <li key={artwork.id} className="flex items-center gap-3 rounded-lg px-1 py-1">
                          <button
                            type="button"
                            onClick={() => setSelectedId(artwork.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <img src={artwork.objectUrl} alt="" className="h-10 w-10 flex-shrink-0 rounded-md bg-[#F3ECE3] object-contain" />
                            <span className="truncate text-sm text-foreground">{artwork.name}</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Remover ${artwork.name}`}
                            onClick={() => removeSelectedById(artwork.id)}
                            className="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {artworkWarning && (
                    <p role="status" className="flex items-start gap-2 rounded-lg bg-brand-yellow/20 px-3 py-2 text-xs leading-snug text-foreground">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
                      {artworkWarning}
                    </p>
                  )}
                  {editorError && (
                    <p role="alert" className="text-sm font-medium text-destructive">{editorError}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-foreground">Texto</h4>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={addText} className="min-h-11 flex-1 gap-2">
                      <Type className="h-4 w-4" aria-hidden />
                      Adicionar texto
                    </Button>
                    {selectedId && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={removeSelected}
                        className="min-h-11 gap-2 text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                        Remover
                      </Button>
                    )}
                  </div>

                  {selectedText && (
                    <div className="space-y-3 rounded-xl bg-muted/50 p-3">
                      <div className="space-y-1">
                        <label htmlFor="text-content" className="block text-xs font-medium text-muted-foreground">Texto</label>
                        <input
                          id="text-content"
                          value={selectedText.text}
                          onChange={(event) => updateItem(selectedText.id, { text: event.target.value })}
                          className="w-full h-11 rounded-lg border border-border bg-background px-3 text-base md:text-sm"
                        />
                      </div>

                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <div className="space-y-1">
                          <label htmlFor="text-font" className="block text-xs font-medium text-muted-foreground">Fonte</label>
                          <select
                            id="text-font"
                            value={selectedText.fontFamily}
                            onChange={(event) => updateItem(selectedText.id, { fontFamily: event.target.value })}
                            className="w-full h-11 rounded-lg border border-border bg-background px-2 text-base md:text-sm"
                            style={{ fontFamily: selectedText.fontFamily }}
                          >
                            {FONT_OPTIONS.map((fontName) => (
                              <option key={fontName} value={fontName} style={{ fontFamily: fontName }}>
                                {fontName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="text-color" className="block text-xs font-medium text-muted-foreground">Cor</label>
                          <input
                            id="text-color"
                            type="color"
                            value={selectedText.fill}
                            onChange={(event) => updateItem(selectedText.id, { fill: event.target.value })}
                            className="h-11 w-14 rounded-lg border border-border bg-background p-1"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-background p-1" role="group" aria-label="Alinhamento">
                        {([
                          ["left", "Esquerda"],
                          ["center", "Centro"],
                          ["right", "Direita"],
                        ] as const).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={selectedText.align === value}
                            onClick={() => updateItem(selectedText.id, { align: value })}
                            className={`min-h-9 rounded-md text-xs font-semibold ${
                              selectedText.align === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="text-size" className="block text-xs font-medium text-muted-foreground">
                          Tamanho: <span className="tabular-nums">{Math.round(selectedText.fontSize)}</span>
                        </label>
                        <input
                          id="text-size"
                          type="range"
                          min={12}
                          max={120}
                          value={selectedText.fontSize}
                          onChange={(event) => updateItem(selectedText.id, { fontSize: Number(event.target.value) })}
                          className="w-full accent-[#217BAE]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label htmlFor="print-location" className="text-sm font-semibold text-foreground">
                    Local da estampa — {SIDE_LABEL[side].toLowerCase()}
                  </label>
                  <select
                    id="print-location"
                    value={printKey}
                    onChange={(event) =>
                      setPrintProfile((previous) => ({ ...previous, [side]: event.target.value }))
                    }
                    className="w-full h-11 rounded-lg border border-border bg-background px-3 text-base md:text-sm"
                  >
                    {Object.entries(printOptions).map(([key, option]) => (
                      <option key={key} value={key}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </section>
        )}

        {!submittedOrder && step === "contact" && selectedProduct && (
          <section className="space-y-5">
            <div>
              <h3 ref={stepHeadingRef} tabIndex={-1} className="text-xl md:text-2xl font-bold text-foreground outline-none">
                Para quem enviamos a prova digital?
              </h3>
              <p className="text-sm text-muted-foreground">
                Última etapa. Ao enviar, o WhatsApp abre com o pedido preenchido e respondemos com o mockup e o valor final.
              </p>
            </div>

            <div className="grid lg:grid-cols-[1.15fr_0.85fr] gap-6">
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSubmitOrder();
                }}
                className="grid content-start gap-4 md:grid-cols-2"
              >
                <Field id="customer-name" label="Nome" required error={showError("name")}>
                  <input
                    id="customer-name"
                    autoComplete="name"
                    value={customer.name}
                    onChange={(event) => setCustomer((previous) => ({ ...previous, name: event.target.value }))}
                    onBlur={() => markTouched("name")}
                    aria-invalid={Boolean(showError("name"))}
                    aria-describedby={showError("name") ? "customer-name-error" : undefined}
                    className={inputClass(Boolean(showError("name")))}
                  />
                </Field>

                <Field id="customer-company" label="Empresa ou escola (opcional)">
                  <input
                    id="customer-company"
                    autoComplete="organization"
                    value={customer.company}
                    onChange={(event) => setCustomer((previous) => ({ ...previous, company: event.target.value }))}
                    className={inputClass(false)}
                  />
                </Field>

                <Field id="customer-whatsapp" label="WhatsApp" required error={showError("whatsapp")}>
                  <input
                    id="customer-whatsapp"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel-national"
                    value={customer.whatsapp}
                    onChange={(event) =>
                      setCustomer((previous) => ({ ...previous, whatsapp: formatPhone(event.target.value) }))
                    }
                    onBlur={() => markTouched("whatsapp")}
                    placeholder="(21) 99999-9999"
                    aria-invalid={Boolean(showError("whatsapp"))}
                    aria-describedby={showError("whatsapp") ? "customer-whatsapp-error" : undefined}
                    className={inputClass(Boolean(showError("whatsapp")))}
                  />
                </Field>

                <Field id="customer-email" label="Email (opcional)" error={showError("email")}>
                  <input
                    id="customer-email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={customer.email}
                    onChange={(event) => setCustomer((previous) => ({ ...previous, email: event.target.value }))}
                    onBlur={() => markTouched("email")}
                    aria-invalid={Boolean(showError("email"))}
                    aria-describedby={showError("email") ? "customer-email-error" : undefined}
                    className={inputClass(Boolean(showError("email")))}
                  />
                </Field>

                <Field id="customer-city" label="Cidade (opcional)" hint="Ajuda a calcular o frete">
                  <input
                    id="customer-city"
                    autoComplete="address-level2"
                    value={customer.city}
                    onChange={(event) => setCustomer((previous) => ({ ...previous, city: event.target.value }))}
                    placeholder="Rio de Janeiro, RJ"
                    className={inputClass(false)}
                  />
                </Field>

                <Field id="customer-deadline" label="Precisa receber até (opcional)" hint={`Produção ${LEAD_TIME_COPY}`}>
                  <input
                    id="customer-deadline"
                    type="date"
                    min={todayIso}
                    value={customer.deadline}
                    onChange={(event) => setCustomer((previous) => ({ ...previous, deadline: event.target.value }))}
                    className={inputClass(false)}
                  />
                </Field>

                <div className="md:col-span-2">
                  <Field id="customer-notes" label="Observações (opcional)" hint="Técnica preferida, referências, nomes e números nas costas">
                    <textarea
                      id="customer-notes"
                      rows={3}
                      value={customer.notes}
                      onChange={(event) => setCustomer((previous) => ({ ...previous, notes: event.target.value }))}
                      className={`${inputClass(false)} h-auto py-2`}
                    />
                  </Field>
                </div>

                {formError && (
                  <p role="alert" className="md:col-span-2 text-sm font-semibold text-destructive">{formError}</p>
                )}
                <button type="submit" className="sr-only" tabIndex={-1}>Enviar</button>
              </form>

              <aside className="space-y-4 rounded-xl bg-muted/50 p-5 lg:self-start" aria-label="Resumo do pedido">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-foreground">Seu pedido</h4>
                  <button
                    type="button"
                    onClick={() => setStep("customize")}
                    className="min-h-9 rounded-md px-2 text-sm font-semibold text-secondary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Editar arte
                  </button>
                </div>

                {previewThumbs}

                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Peça</dt>
                    <dd className="font-semibold text-foreground">{selectedProduct.name}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Cor</dt>
                    <dd className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ backgroundColor: productColor }} aria-hidden />
                      {colorLabel(productColor)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Tamanhos</dt>
                    <dd className="text-right font-semibold tabular-nums text-foreground">
                      {filledSizes.map((item) => `${item.size === "UN" ? "Único" : item.size} ×${item.value}`).join(" · ")}
                    </dd>
                  </div>
                  {sides.map((sideName) => (
                    <div key={sideName} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{SIDE_LABEL[sideName]}</dt>
                      <dd className="text-right font-semibold text-foreground">
                        {designs[sideName].items.length > 0 ? resolvePrintProfileBySide(sideName).label : "Sem estampa"}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="flex items-end justify-between gap-3 border-t border-border pt-3">
                  <span className="flex flex-col font-semibold text-foreground">
                    Total estimado
                    <span className="text-xs font-normal tabular-nums text-muted-foreground">
                      {totalQty} {totalQty === 1 ? "peça" : "peças"}
                    </span>
                  </span>
                  <span className="whitespace-nowrap text-xl font-bold tabular-nums text-foreground">{money(totalPrice)}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Valor de referência, sem frete. Você recebe a prova digital gratuita e confirma tudo antes da produção.
                </p>
              </aside>
            </div>
          </section>
        )}
      </div>

      {!submittedOrder && (
        <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-border bg-card/95 px-5 py-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 md:static md:border-t-0 md:bg-card md:px-8 md:pb-6 md:pt-0">
          {currentStepIndex > 0 ? (
            <Button variant="outline" onClick={goBack} className="min-h-11 gap-1">
              <ChevronLeft className="h-4 w-4" aria-hidden />
              Voltar
            </Button>
          ) : (
            <div />
          )}

          {step !== "contact" ? (
            <Button
              variant="cta"
              onClick={goNext}
              disabled={isSubmitting || !canProceedFromStep(step)}
              className="min-h-11 gap-2 hover:scale-100"
            >
              {step === "details" && totalQty > 0 ? (
                <>
                  Continuar
                  <span className="hidden sm:inline font-normal opacity-90 tabular-nums">· {totalQty} pç · {money(totalPrice)}</span>
                </>
              ) : step === "product" ? (
                "Continuar"
              ) : step === "customize" ? (
                "Revisar e enviar"
              ) : (
                "Continuar"
              )}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
          ) : (
            <Button
              variant="whatsapp"
              onClick={() => void handleSubmitOrder()}
              disabled={isSubmitting}
              aria-disabled={!contactIsValid}
              className="min-h-11 flex-1 gap-2 hover:scale-100 sm:flex-none"
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              {isSubmitting ? (
                "Enviando…"
              ) : (
                <>
                  <span className="sm:hidden">Enviar no WhatsApp</span>
                  <span className="hidden sm:inline">Enviar pedido pelo WhatsApp</span>
                </>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
