import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { 
  Image as ImageIcon, 
  Upload, 
  Download, 
  Eye, 
  EyeOff, 
  Check, 
  Loader2, 
  X, 
  Languages, 
  Edit3, 
  Sliders, 
  RefreshCw,
  Sparkles,
  Info,
  ChevronDown
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';

interface TranslationBlock {
  originalText: string;
  translatedText: string;
  boundingBox: [number, number, number, number]; // [ymin, xmin, ymax, xmax] (0 to 1000)
  textColor: string;
  backgroundColor: string;
  isBold?: boolean;
  hasOutline?: boolean;
  // Custom interactive editing fields:
  fontSizeScale?: number;
  customTextColor?: string;
  customBackgroundColor?: string;
  customIsBold?: boolean;
  customHasOutline?: boolean;
}

interface ImageTranslatorProps {
  sourceLang: string;
  targetLang: string;
  setSourceLang: (lang: 'ja' | 'vi') => void;
  setTargetLang: (lang: 'ja' | 'vi') => void;
  rules: string;
  glossary: any[];
}

export default function ImageTranslator({ sourceLang, targetLang, setSourceLang, setTargetLang, rules, glossary }: ImageTranslatorProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imgElement, setImgElement] = useState<HTMLImageElement | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState<number>(0);
  const [blocks, setBlocks] = useState<TranslationBlock[]>([]);
  const [selectedBlockIdx, setSelectedBlockIdx] = useState<number | null>(null);
  const [canvasViewMode, setCanvasViewMode] = useState<'original' | 'inpainted' | 'typeset'>('typeset');
  const [error, setError] = useState<string | null>(null);
  const [dragHoverCanvasIdx, setDragHoverCanvasIdx] = useState<number | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageContainerRef = useRef<HTMLDivElement>(null);

  const onDrop = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length > 0) {
      const file = acceptedFiles[0];
      setSelectedFile(file);
      setBlocks([]);
      setSelectedBlockIdx(null);
      setError(null);

      const reader = new FileReader();
      reader.onload = () => {
        setImageSrc(reader.result as string);
        const img = new Image();
        img.src = reader.result as string;
        img.onload = () => {
          setImgElement(img);
        };
      };
      reader.readAsDataURL(file);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.bmp']
    },
    maxFiles: 1
  });

  // Handle Paste Image Event from clipboard
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const file = items[i].getAsFile();
          if (file) {
            onDrop([file]);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [onDrop]);

  // Translate Image via backend post
  const translateImage = async () => {
    if (!imageSrc || !selectedFile) return;
    setIsProcessing(true);
    setProcessingStep(1); // Bước 1: nhận ảnh
    setError(null);

    try {
      // Step 2: Quét chữ (Progress indicators)
      setTimeout(() => setProcessingStep(2), 1500);

      // Extract raw base64 data
      const base64Data = imageSrc.split(',')[1];
      const mimeType = selectedFile.type;

      // Translate via Gemini on API server
      const response = await fetch('/api/translate-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image: base64Data,
          mimeType,
          sourceLang,
          targetLang,
          rules,
          glossary,
          apiKey: localStorage.getItem('gemini_api_key') || ''
        })
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to translate image');
      }

      setProcessingStep(3); // Bước 3: Xóa nền
      await new Promise((resolve) => setTimeout(resolve, 1000));

      setProcessingStep(4); // Bước 4: Dịch thuật
      const data = await response.json();

      setProcessingStep(5); // Bước 5: Hoàn tất typesetting
      await new Promise((resolve) => setTimeout(resolve, 800));

      if (data && data.blocks) {
        // Hydrate Blocks with default interactive multipliers
        const hydratedBlocks = data.blocks.map((b: TranslationBlock) => ({
          ...b,
          fontSizeScale: 1.0,
          customTextColor: b.textColor,
          customBackgroundColor: b.backgroundColor,
          customIsBold: b.isBold ?? false,
          customHasOutline: b.hasOutline ?? false,
        }));
        setBlocks(hydratedBlocks);
        setCanvasViewMode('typeset');
      } else {
        throw new Error('No translated blocks were detected.');
      }
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Error executing image translation.');
    } finally {
      setIsProcessing(false);
      setProcessingStep(0);
    }
  };

  // Helper inside typesetting draw wrapping text
  const drawWrappedText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    textColor: string,
    outlineColor: string,
    scale: number,
    isBold: boolean = false,
    hasOutline: boolean = false
  ) => {
    // Autoscaling algorithm
    let fontSize = Math.max(8, h * 0.75 * scale);
    const words = text.split(' ');
    let lines: string[] = [];
    const fontWeight = isBold ? 'bold' : 'normal';

    // Binary search/iteration to pack text neatly into bounding box
    while (fontSize > 6) {
      ctx.font = `${fontWeight} ${fontSize}px "Inter", "Noto Sans JP", sans-serif`;
      lines = [];
      let currentLine = '';

      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const lineWithWord = currentLine ? `${currentLine} ${word}` : word;
        const metrics = ctx.measureText(lineWithWord);

        if (metrics.width < w) {
          currentLine = lineWithWord;
        } else {
          if (currentLine) {
            lines.push(currentLine);
          }
          currentLine = word;
        }
      }
      if (currentLine) {
        lines.push(currentLine);
      }

      // Check if text wraps beyond block height
      const totalHeight = lines.length * fontSize * 1.2;
      if (totalHeight <= h && lines.every(line => ctx.measureText(line).width <= w)) {
        break;
      }
      fontSize -= 1; // shrink font size to fit limits
    }

    // Set styling
    ctx.font = `${fontWeight} ${fontSize}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textColor;
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = Math.max(2, fontSize * 0.15);
    ctx.lineJoin = 'round';

    const lineHeight = fontSize * 1.25;
    const startY = y + (h - (lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, idx) => {
      const lineY = startY + idx * lineHeight;
      const lineX = x + w / 2;
      
      // Draw subtitle outline if hasOutline flag is true
      if (hasOutline) {
        ctx.strokeText(line, lineX, lineY);
      }
      ctx.fillText(line, lineX, lineY);
    });
  };

  // Canvas Redrawing loop triggers dynamically on block update or layer mode toggles
  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgElement) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Standardize canvas dimensions matching native image coordinates
    canvas.width = imgElement.naturalWidth || imgElement.width;
    canvas.height = imgElement.naturalHeight || imgElement.height;

    // 1. Draw Background Image
    ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);

    // 2. Perform background inpainting if not in standard original view mode
    if (canvasViewMode !== 'original' && blocks.length > 0) {
      blocks.forEach((block) => {
        const [ymin, xmin, ymax, xmax] = block.boundingBox;
        const x = (xmin / 1000) * canvas.width;
        const y = (ymin / 1000) * canvas.height;
        const w = ((xmax - xmin) / 1000) * canvas.width;
        const h = ((ymax - ymin) / 1000) * canvas.height;

        // Add 3px outer expansion padding to perfectly clean text anti-aliasing artifacts
        const padX = Math.max(2, w * 0.02 + 1);
        const padY = Math.max(2, h * 0.02 + 1);
        const ex = Math.max(0, x - padX);
        const ey = Math.max(0, y - padY);
        const ew = Math.min(canvas.width - ex, w + padX * 2);
        const eh = Math.min(canvas.height - ey, h + padY * 2);

        // Fill background
        ctx.fillStyle = block.customBackgroundColor || block.backgroundColor || '#1e293b';
        ctx.fillRect(ex, ey, ew, eh);
      });
    }

    // 3. Typeset new text
    if (canvasViewMode === 'typeset' && blocks.length > 0) {
      blocks.forEach((block) => {
        const [ymin, xmin, ymax, xmax] = block.boundingBox;
        const x = (xmin / 1000) * canvas.width;
        const y = (ymin / 1000) * canvas.height;
        const w = ((xmax - xmin) / 1000) * canvas.width;
        const h = ((ymax - ymin) / 1000) * canvas.height;

        const textColor = block.customTextColor || block.textColor || '#FFFFFF';
        
        // Dynamic inverse text outline selector
        const isDarkText = textColor.toLowerCase() === '#ffffff' ? false : true;
        const outlineColor = isDarkText ? '#FFFFFF' : '#000000';

        const isBoldBlock = block.customIsBold !== undefined ? block.customIsBold : (block.isBold ?? false);
        const hasOutlineBlock = block.customHasOutline !== undefined ? block.customHasOutline : (block.hasOutline ?? false);

        drawWrappedText(
          ctx,
          block.translatedText,
          x,
          y,
          w,
          h,
          textColor,
          outlineColor,
          block.fontSizeScale || 1.0,
          isBoldBlock,
          hasOutlineBlock
        );
      });
    }

    // 4. Overlaid Highlights for active elements
    if (selectedBlockIdx !== null && blocks[selectedBlockIdx]) {
      const block = blocks[selectedBlockIdx];
      const [ymin, xmin, ymax, xmax] = block.boundingBox;
      const x = (xmin / 1000) * canvas.width;
      const y = (ymin / 1000) * canvas.height;
      const w = ((xmax - xmin) / 1000) * canvas.width;
      const h = ((ymax - ymin) / 1000) * canvas.height;

      ctx.strokeStyle = '#2563eb'; // Deep theme blue outline
      ctx.lineWidth = Math.max(3, canvas.width * 0.005);
      ctx.setLineDash([8, 4]); // dashed border focus
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      
      // highlight background overlay
      ctx.fillStyle = 'rgba(37, 99, 235, 0.15)';
      ctx.fillRect(x, y, w, h);
    }

    if (dragHoverCanvasIdx !== null && blocks[dragHoverCanvasIdx]) {
      const block = blocks[dragHoverCanvasIdx];
      const [ymin, xmin, ymax, xmax] = block.boundingBox;
      const x = (xmin / 1000) * canvas.width;
      const y = (ymin / 1000) * canvas.height;
      const w = ((xmax - xmin) / 1000) * canvas.width;
      const h = ((ymax - ymin) / 1000) * canvas.height;

      ctx.strokeStyle = '#22c55e'; // Green drag focus outline
      ctx.lineWidth = Math.max(2, canvas.width * 0.004);
      ctx.strokeRect(x, y, w, h);
    }

  }, [imgElement, blocks, canvasViewMode, selectedBlockIdx, dragHoverCanvasIdx]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  // Handle click on canvas bounding box matching coordinates
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || blocks.length === 0) return;

    const rect = canvas.getBoundingClientRect();
    // Translate browser coordinates back to natural coordinate ratio
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const clickX = (e.clientX - rect.left) * scaleX;
    const clickY = (e.clientY - rect.top) * scaleY;

    // Detect if we clicked inside any block box
    let clickedIndex: number | null = null;
    for (let i = 0; i < blocks.length; i++) {
      const [ymin, xmin, ymax, xmax] = blocks[i].boundingBox;
      const x = (xmin / 1000) * canvas.width;
      const y = (ymin / 1000) * canvas.height;
      const w = ((xmax - xmin) / 1000) * canvas.width;
      const h = ((ymax - ymin) / 1000) * canvas.height;

      if (clickX >= x && clickX <= x + w && clickY >= y && clickY <= y + h) {
        clickedIndex = i;
        break;
      }
    }

    setSelectedBlockIdx(clickedIndex);
  };

  // Monitor mouse movements to trigger cursor pointers on box regions
  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || blocks.length === 0) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const mouseX = (e.clientX - rect.left) * scaleX;
    const mouseY = (e.clientY - rect.top) * scaleY;

    let hoverIndex: number | null = null;
    for (let i = 0; i < blocks.length; i++) {
      const [ymin, xmin, ymax, xmax] = blocks[i].boundingBox;
      const x = (xmin / 1000) * canvas.width;
      const y = (ymin / 1000) * canvas.height;
      const w = ((xmax - xmin) / 1000) * canvas.width;
      const h = ((ymax - ymin) / 1000) * canvas.height;

      if (mouseX >= x && mouseX <= x + w && mouseY >= y && mouseY <= y + h) {
        hoverIndex = i;
        break;
      }
    }

    setDragHoverCanvasIdx(hoverIndex);
    canvas.style.cursor = hoverIndex !== null ? 'pointer' : 'default';
  };

  // Block field state updates dynamically trigger canvas redraw
  const handleBlockChange = (index: number, fields: Partial<TranslationBlock>) => {
    setBlocks((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], ...fields };
      return copy;
    });
  };

  // Save localized typeset image output from canvas drawing to browser client downloads
  const handleDownloadImage = () => {
    const canvas = canvasRef.current;
    if (!canvas || !selectedFile) return;

    const uri = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = uri;
    a.download = `translated_${selectedFile.name.split('.')[0] || 'img'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <ImageIcon size={20} className="text-blue-600 dark:text-blue-400" />
          Image Translation (Dịch Hình Ảnh)
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 dark:bg-purple-900/40 border border-purple-100 dark:border-purple-800 text-purple-600 dark:text-purple-400">
            AUTO IMAGE OCR & TYPESET
          </span>
        </h2>
        {imageSrc && !isProcessing && (
          <button 
            onClick={() => {
              setSelectedFile(null);
              setImageSrc(null);
              setImgElement(null);
              setBlocks([]);
              setSelectedBlockIdx(null);
              setError(null);
            }}
            className="text-xs text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 px-2.5 py-1.5 rounded-xl transition-colors flex items-center gap-1.5 font-semibold"
          >
            <X size={14} /> Reset Workflow
          </button>
        )}
      </div>

      {/* Language Direction Toggle Buttons */}
      <div className="flex flex-col items-center gap-2 bg-slate-50/50 dark:bg-slate-800/20 p-3 rounded-2xl border border-slate-100 dark:border-slate-800 max-w-lg mx-auto w-full shadow-sm">
        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tracking-wider uppercase flex items-center gap-1">
          <Languages size={12} className="text-blue-500" />
          Hướng dịch (Translation Direction)
        </span>
        <div className="flex gap-2 w-full">
          <button
            onClick={() => {
              setSourceLang('ja');
              setTargetLang('vi');
            }}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all duration-200 border cursor-pointer",
              sourceLang === 'ja' && targetLang === 'vi'
                ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20"
                : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600"
            )}
          >
            <span className="text-base">🇯🇵</span> JP ➔ VN <span className="text-base">🇻🇳</span>
            <span className="text-[10px] font-normal opacity-75 hidden sm:inline">(Nhật ➔ Việt)</span>
          </button>
          <button
            onClick={() => {
              setSourceLang('vi');
              setTargetLang('ja');
            }}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all duration-200 border cursor-pointer",
              sourceLang === 'vi' && targetLang === 'ja'
                ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20"
                : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600"
            )}
          >
            <span className="text-base">🇻🇳</span> VN ➔ JP <span className="text-base">🇯🇵</span>
            <span className="text-[10px] font-normal opacity-75 hidden sm:inline">(Việt ➔ Nhật)</span>
          </button>
        </div>
      </div>

      {!imageSrc ? (
        <div className="max-w-2xl mx-auto">
          <div 
            {...getRootProps()} 
            className={cn(
              "border-2 border-dashed rounded-3xl p-10 flex flex-col items-center justify-center gap-4 transition-all cursor-pointer group bg-white dark:bg-slate-800/40 relative overflow-hidden",
              isDragActive ? "border-blue-500 bg-blue-50 dark:bg-blue-900/10" : "border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 hover:bg-slate-50 dark:hover:bg-slate-800/80"
            )}
          >
            <input {...getInputProps()} />
            <div className="p-4 bg-blue-50 dark:bg-blue-900/40 rounded-full text-blue-600 dark:text-blue-400 group-hover:scale-110 transition-transform">
              <Upload size={32} />
            </div>
            <div className="text-center">
              <p className="font-semibold text-slate-700 dark:text-slate-200">Kéo thả ảnh hoặc click để bắt đầu</p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">Hỗ trợ PNG, JPG, WEBP, BMP. Có thể dùng tổ hợp phím Ctrl + V để dán trực tiếp ảnh từ Clipboard.</p>
            </div>
            
            <div className="absolute inset-0 bg-blue-600/5 opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-300" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          
          {/* Main Visual Interactive Stage (9 Columns on lg) */}
          <div className="lg:col-span-8 space-y-4">
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-3xl p-4 shadow-sm space-y-4">
              
              {/* Toolbar Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Hiển thị lớp màn hình:</span>
                  <div className="flex bg-slate-100 dark:bg-slate-900 p-0.5 rounded-xl border border-slate-200 dark:border-slate-800">
                    <button
                      onClick={() => setCanvasViewMode('original')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
                        canvasViewMode === 'original' 
                          ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm" 
                          : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                      )}
                    >
                      Ảnh Gốc
                    </button>
                    <button
                      onClick={() => setCanvasViewMode('inpainted')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
                        canvasViewMode === 'inpainted' 
                          ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm" 
                          : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                      )}
                      disabled={blocks.length === 0}
                    >
                      Xóa Chữ Cũ
                    </button>
                    <button
                      onClick={() => setCanvasViewMode('typeset')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
                        canvasViewMode === 'typeset' 
                          ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm" 
                          : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                      )}
                      disabled={blocks.length === 0}
                    >
                      Ảnh Đã Dịch
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  {blocks.length === 0 ? (
                    <button
                      onClick={translateImage}
                      disabled={isProcessing}
                      className="px-5 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-purple-200 dark:shadow-purple-900/20 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                    >
                      {isProcessing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                      Tiến hành dịch ảnh (OCR)
                    </button>
                  ) : (
                    <button
                      onClick={handleDownloadImage}
                      className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-blue-200 dark:shadow-blue-900/20 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                    >
                      <Download size={14} /> Tải ảnh về (.PNG)
                    </button>
                  )}
                </div>
              </div>

              {/* Loader overlay & actual canvas render canvas container */}
              <div 
                ref={imageContainerRef}
                className="relative min-h-[300px] bg-slate-50 dark:bg-slate-900/50 rounded-2xl flex items-center justify-center overflow-hidden border border-slate-100 dark:border-slate-800"
              >
                <canvas 
                  ref={canvasRef}
                  onClick={handleCanvasClick}
                  onMouseMove={handleCanvasMouseMove}
                  className="max-w-full h-auto max-h-[600px] object-contain shadow-inner rounded-xl"
                />

                {/* Interactive State Loader Panel */}
                <AnimatePresence>
                  {isProcessing && (
                    <motion.div 
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center z-50 text-white"
                    >
                      <div className="bg-slate-800/80 max-w-sm w-full p-6 rounded-3xl border border-slate-700 shadow-2xl space-y-6">
                        <div className="flex items-center justify-center p-3 bg-purple-900/50 rounded-full border border-purple-800 w-16 h-16 mx-auto">
                          <Loader2 size={32} className="text-purple-400 animate-spin" />
                        </div>
                        <div className="space-y-1">
                          <p className="font-bold text-lg text-purple-200">Vui lòng chờ một chút...</p>
                          <p className="text-xs text-slate-400">Hệ thống đang thực thi chu trình dịch ảnh 5 bước.</p>
                        </div>

                        {/* Animated Step Pipeline Indicators */}
                        <div className="space-y-3 pt-2 text-left">
                          <div className={cn("text-xs flex items-center gap-2", processingStep >= 1 ? "text-purple-300 font-bold" : "text-slate-500")}>
                            <div className={cn("w-2 h-2 rounded-full", processingStep >= 1 ? "bg-purple-400 animate-pulse" : "bg-slate-700")} />
                            <span>1. Khởi tạo & nạp thông số ảnh gốc</span>
                          </div>
                          <div className={cn("text-xs flex items-center gap-2", processingStep >= 2 ? "text-purple-300 font-bold" : "text-slate-500")}>
                            <div className={cn("w-2 h-2 rounded-full", processingStep >= 2 ? "bg-purple-400 animate-pulse" : "bg-slate-700")} />
                            <span>2. Quét chữ OCR & định tọa độ Bounding Box</span>
                          </div>
                          <div className={cn("text-xs flex items-center gap-2", processingStep >= 3 ? "text-purple-300 font-bold" : "text-slate-500")}>
                            <div className={cn("w-2 h-2 rounded-full", processingStep >= 3 ? "bg-purple-400 animate-pulse" : "bg-slate-700")} />
                            <span>3. Xử lý thuật toán xóa chữ nền cũ</span>
                          </div>
                          <div className={cn("text-xs flex items-center gap-2", processingStep >= 4 ? "text-purple-300 font-bold" : "text-slate-500")}>
                            <div className={cn("w-2 h-2 rounded-full", processingStep >= 4 ? "bg-purple-400 animate-pulse" : "bg-slate-700")} />
                            <span>4. Dịch thuật theo Glossary & Quy Tắc Game</span>
                          </div>
                          <div className={cn("text-xs flex items-center gap-2", processingStep >= 5 ? "text-purple-300 font-bold" : "text-slate-500")}>
                            <div className={cn("w-2 h-2 rounded-full", processingStep >= 5 ? "bg-purple-400 animate-pulse" : "bg-slate-700")} />
                            <span>5. Tái cấu trúc kiểu chữ (Typesetting)</span>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Informative Tip */}
              {blocks.length > 0 && (
                <div className="flex items-center gap-2 p-3 bg-blue-50/50 dark:bg-slate-900/30 rounded-2xl border border-blue-100/50 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-xs">
                  <Info size={14} className="text-blue-500 shrink-0" />
                  <span>Mẹo: Bạn có thể click trực tiếp vào vùng chữ trên ảnh để chọn và sửa bản dịch cực nhanh!</span>
                </div>
              )}
            </div>

            {error && (
              <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/20 rounded-2xl text-red-600 dark:text-red-400 text-sm flex gap-2">
                <span className="font-bold">Lỗi:</span>
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Sidebar Editor Tools (4 Columns on lg) */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-3xl p-5 shadow-sm space-y-5 h-[692px] overflow-auto">
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm border-b border-slate-100 dark:border-slate-700 pb-3 uppercase tracking-wider">
              Lớp Phân giải Chữ ({blocks.length} Vùng)
            </h3>

            {blocks.length === 0 ? (
              <div className="text-center py-24 text-slate-400 dark:text-slate-500 italic text-xs space-y-3">
                <ImageIcon className="mx-auto text-slate-300" size={32} />
                <p>Nạp hình ảnh và nhấn nút dịch để phân tích các lớp tọa độ văn bản.</p>
              </div>
            ) : (
              <div className="space-y-4">
                
                {/* Selected block editor */}
                {selectedBlockIdx !== null && blocks[selectedBlockIdx] && (
                  <div className="p-4 bg-blue-50/30 dark:bg-blue-900/10 border border-blue-100 dark:border-blue-800/50 rounded-2xl space-y-3">
                    <div className="flex justify-between items-center pb-2 border-b border-blue-100/50 dark:border-blue-800/50">
                      <span className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase">Tùy biến Vùng #{selectedBlockIdx + 1}</span>
                      <button 
                        onClick={() => setSelectedBlockIdx(null)}
                        className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        Đóng
                      </button>
                    </div>

                    {/* Source Text readout */}
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase font-mono">Chữ gốc:</span>
                      <p className="p-2 bg-slate-100 dark:bg-slate-900 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{blocks[selectedBlockIdx].originalText}</p>
                    </div>

                    {/* Editable Vietnamese field */}
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase font-mono">Bản dịch (Sửa trực tiếp):</span>
                      <textarea
                        value={blocks[selectedBlockIdx].translatedText}
                        onChange={(e) => handleBlockChange(selectedBlockIdx, { translatedText: e.target.value })}
                        className="w-full text-xs p-2.5 rounded-xl border border-blue-100 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none h-16"
                        placeholder="Nhập bản dịch..."
                      />
                    </div>

                    {/* Adjustable font scale slider */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] font-bold text-slate-400 font-mono">
                        <span>Cỡ chữ:</span>
                        <span>{Math.round((blocks[selectedBlockIdx].fontSizeScale || 1.0) * 100)}%</span>
                      </div>
                      <input 
                        type="range"
                        min="0.4"
                        max="2.5"
                        step="0.05"
                        value={blocks[selectedBlockIdx].fontSizeScale || 1.0}
                        onChange={(e) => handleBlockChange(selectedBlockIdx, { fontSizeScale: parseFloat(e.target.value) })}
                        className="w-full h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                      />
                    </div>

                    {/* Color inputs */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold text-slate-400 font-mono">Màu chữ:</span>
                        <div className="flex gap-1 items-center">
                          <input 
                            type="color"
                            value={blocks[selectedBlockIdx].customTextColor || blocks[selectedBlockIdx].textColor}
                            onChange={(e) => handleBlockChange(selectedBlockIdx, { customTextColor: e.target.value })}
                            className="w-7 h-7 rounded border-0 cursor-pointer p-0 bg-transparent shrink-0"
                          />
                          <input 
                            type="text"
                            value={blocks[selectedBlockIdx].customTextColor || blocks[selectedBlockIdx].textColor}
                            onChange={(e) => handleBlockChange(selectedBlockIdx, { customTextColor: e.target.value })}
                            className="w-full text-[10px] font-mono p-1 rounded border border-slate-200 dark:border-slate-700 uppercase bg-white dark:bg-slate-900"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] font-bold text-slate-400 font-mono">Màu nền:</span>
                        <div className="flex gap-1 items-center">
                          <input 
                            type="color"
                            value={blocks[selectedBlockIdx].customBackgroundColor || blocks[selectedBlockIdx].backgroundColor}
                            onChange={(e) => handleBlockChange(selectedBlockIdx, { customBackgroundColor: e.target.value })}
                            className="w-7 h-7 rounded border-0 cursor-pointer p-0 bg-transparent shrink-0"
                          />
                          <input 
                            type="text"
                            value={blocks[selectedBlockIdx].customBackgroundColor || blocks[selectedBlockIdx].backgroundColor}
                            onChange={(e) => handleBlockChange(selectedBlockIdx, { customBackgroundColor: e.target.value })}
                            className="w-full text-[10px] font-mono p-1 rounded border border-slate-200 dark:border-slate-700 uppercase bg-white dark:bg-slate-900"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Bold & Stroke Toggles */}
                    <div className="flex justify-between items-center bg-slate-100/50 dark:bg-slate-900/50 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={blocks[selectedBlockIdx].customIsBold !== undefined ? blocks[selectedBlockIdx].customIsBold : (blocks[selectedBlockIdx].isBold ?? false)}
                          onChange={(e) => handleBlockChange(selectedBlockIdx, { customIsBold: e.target.checked })}
                          className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 w-3.5 h-3.5 accent-blue-600"
                        />
                        <span>Chữ Đậm (Bold)</span>
                      </label>

                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={blocks[selectedBlockIdx].customHasOutline !== undefined ? blocks[selectedBlockIdx].customHasOutline : (blocks[selectedBlockIdx].hasOutline ?? false)}
                          onChange={(e) => handleBlockChange(selectedBlockIdx, { customHasOutline: e.target.checked })}
                          className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 w-3.5 h-3.5 accent-blue-600"
                        />
                        <span>Có Viền (Stroke)</span>
                      </label>
                    </div>

                    {/* Redraw check button */}
                    <div className="flex gap-2 pt-1 font-mono">
                      <button
                        onClick={() => {
                          const originalItem = blocks[selectedBlockIdx];
                          handleBlockChange(selectedBlockIdx, {
                            translatedText: originalItem.translatedText,
                            fontSizeScale: 1.0,
                            customTextColor: originalItem.textColor,
                            customBackgroundColor: originalItem.backgroundColor,
                            customIsBold: originalItem.isBold ?? false,
                            customHasOutline: originalItem.hasOutline ?? false
                          });
                        }}
                        className="flex-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-900 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg text-[10px] font-semibold transition-all border border-slate-200 dark:border-slate-700"
                      >
                        Khôi phục gốc
                      </button>
                    </div>

                  </div>
                )}

                {/* Listing of all blocks */}
                <div className="space-y-2 pt-2">
                  {blocks.map((block, idx) => (
                    <div 
                      key={idx}
                      onClick={() => setSelectedBlockIdx(idx)}
                      onMouseEnter={() => setDragHoverCanvasIdx(idx)}
                      onMouseLeave={() => setDragHoverCanvasIdx(null)}
                      className={cn(
                        "p-3 rounded-2xl hover:bg-slate-50 dark:hover:bg-slate-700/50 cursor-pointer border transition-all text-left",
                        selectedBlockIdx === idx 
                          ? "border-blue-500 bg-blue-50/50 dark:bg-blue-900/10 shadow-sm" 
                          : "border-slate-100 dark:border-slate-800"
                      )}
                    >
                      <div className="flex justify-between items-center mb-1.5 font-mono">
                        <span className="text-[10px] font-bold text-slate-400">VÙNG VĂN BẢN #{idx + 1}</span>
                        <div className="flex items-center gap-1.5 text-[9px] font-semibold text-slate-500">
                          {block.customTextColor && (
                            <div className="w-2 h-2 rounded-full border border-slate-300" style={{ backgroundColor: block.customTextColor }} />
                          )}
                          <span>Y:{Math.round(block.boundingBox[0])}</span>
                        </div>
                      </div>
                      
                      <p className="text-[11px] font-bold text-slate-700 dark:text-slate-100 truncate">{block.translatedText}</p>
                      <p className="text-[9px] text-slate-400 dark:text-slate-500 truncate mt-0.5 font-mono leading-relaxed">{block.originalText}</p>
                    </div>
                  ))}
                </div>

              </div>
            )}
          </div>

        </div>
      )}
    </div>
  );
}
