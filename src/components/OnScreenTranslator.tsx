import { useState, useEffect } from 'react';
import { 
  Terminal, 
  Download, 
  Copy, 
  Check, 
  Monitor, 
  Cpu, 
  Sparkles, 
  Key, 
  BookOpen, 
  Layers, 
  AlertCircle 
} from 'lucide-react';

interface OnScreenTranslatorProps {
  rules: string;
  glossary: Array<{ term: string; translation: string; note?: string }>;
}

export default function OnScreenTranslator({ rules, glossary }: OnScreenTranslatorProps) {
  const [copied, setCopied] = useState(false);
  const [pythonScript, setPythonScript] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // Fetch python script content so users can view or copy it directly
    const loadScript = async () => {
      try {
        const res = await fetch('/api/onscreen/script');
        if (res.ok) {
          const text = await res.text();
          setPythonScript(text);
        } else {
          setError('Could not dynamically load Python helper. You can still download it below!');
        }
      } catch (err) {
        setError('Could not connect to helper script server.');
      }
    };
    loadScript();
  }, []);

  const handleCopyCode = () => {
    if (!pythonScript) return;
    navigator.clipboard.writeText(pythonScript);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    window.open('/api/onscreen/script', '_blank');
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-100 dark:border-slate-800 shadow-md max-w-4xl mx-auto space-y-8">
      {/* Hero section */}
      <div className="flex flex-col md:flex-row gap-6 items-center">
        <div className="p-4 bg-blue-50 dark:bg-blue-900/40 rounded-3xl text-blue-600 dark:text-blue-400">
          <Monitor size={48} className="animate-pulse" />
        </div>
        <div className="space-y-2 text-center md:text-left">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 text-xs font-semibold rounded-full">
            <Sparkles size={12} /> Live Overlay Translation
          </div>
          <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-150">On-Screen Translator</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            Dịch trực tiếp tại chỗ đè thẳng chữ dịch lên game, trình duyệt, hay ứng dụng đang chạy (Slack, Unity) 
            thay vì phải chụp màn hình hay cắt ảnh thủ công.
          </p>
        </div>
      </div>

      {/* Architecture Highlights */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-3">
          <div className="p-2 w-fit bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <Cpu size={20} />
          </div>
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">1. Đọc Text Trực Tiếp</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Dùng Windows UI Automation đọc string trực tiếp dưới trỏ chuột, kèm tọa độ pixel thật mà không cần tài nguyên đồ họa.
          </p>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-3">
          <div className="p-2 w-fit bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-xl">
            <Layers size={20} />
          </div>
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">2. OCR Silent Fallback</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Nếu ứng dụng chặn API (Unity Editor, Canvas), module sẽ tự động chụp ảnh siêu nhỏ quanh chuột và chạy siêu tốc qua Windows Media OCR.
          </p>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-3">
          <div className="p-2 w-fit bg-violet-50 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400 rounded-xl">
            <BookOpen size={20} />
          </div>
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">3. Áp Glossary & Rules</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Gửi yêu cầu lên Gemini API kèm theo Glossary thuật ngữ dồi dào, và hệ thống Luật dịch Persona Game đã lưu trữ trên eBot.
          </p>
        </div>
      </div>

      {/* Operations Quick Start */}
      <div className="p-6 bg-slate-50 dark:bg-slate-800/70 rounded-2xl border border-slate-100 dark:border-slate-750 space-y-4">
        <h3 className="text-base font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
          <Terminal size={18} className="text-blue-500" /> Hướng Dẫn Sử Dụng Nhanh (Step-by-Step Run)
        </h3>
        
        <div className="space-y-4 text-sm text-slate-600 dark:text-slate-350">
          <div className="flex gap-4 items-start">
            <div className="flex items-center justify-center font-bold font-mono text-xs w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">1</div>
            <div className="space-y-2">
              <p className="font-semibold text-slate-700 dark:text-slate-200">Tải tệp tin code Python Translator</p>
              <div className="flex gap-2">
                <button 
                  onClick={handleDownload}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all"
                >
                  <Download size={14} /> Tải Script (.py)
                </button>
                <button 
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-250 rounded-xl text-xs font-semibold transition-all relative"
                >
                  {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />} 
                  {copied ? 'Đã copy!' : 'Copy Mã Script'}
                </button>
              </div>
            </div>
          </div>

          <div className="flex gap-4 items-start">
            <div className="flex items-center justify-center font-bold font-mono text-xs w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">2</div>
            <div className="space-y-2 w-full">
              <p className="font-semibold text-slate-700 dark:text-slate-200">Cài đặt các gói thư viện cần thiết</p>
              <p className="text-xs text-slate-400">Mở Command Prompt (cmd) hoặc PowerShell trên máy tính và chạy dòng lệnh sau:</p>
              <div className="bg-slate-900 text-emerald-400 dark:bg-black/80 font-mono text-xs p-3 rounded-xl border border-slate-800 flex justify-between items-center group overflow-x-auto w-full">
                <span>pip install keyboard pyautogui uiautomation pillow pytesseract google-generativeai PyQt6</span>
                <button 
                  onClick={() => {
                    navigator.clipboard.writeText("pip install keyboard pyautogui uiautomation pillow pytesseract google-generativeai PyQt6");
                    alert("Đã sao chép câu lệnh tải thư viện!");
                  }}
                  className="text-slate-500 hover:text-white transition-colors"
                >
                  <Copy size={14} />
                </button>
              </div>
            </div>
          </div>

          <div className="flex gap-4 items-start">
            <div className="flex items-center justify-center font-bold font-mono text-xs w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">3</div>
            <div className="space-y-1">
              <p className="font-semibold text-slate-700 dark:text-slate-200">Cấu hình API Key (Environmental Key)</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chương trình tự động phát hiện API Key trong môi trường hệ thống. Bạn có thể gán biến môi trường bằng cách gõ: <code className="font-mono text-blue-600 dark:text-blue-400 px-1 rounded">set GEMINI_API_KEY=YOUR_KEY</code> trước khi chạy hoặc dán thẳng Key vào bảng thiết lập Admin của Script.
              </p>
            </div>
          </div>

          <div className="flex gap-4 items-start">
            <div className="flex items-center justify-center font-bold font-mono text-xs w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">4</div>
            <div className="space-y-2">
              <p className="font-semibold text-slate-700 dark:text-slate-200">Khởi chạy và Trải nghiệm</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Chạy tệp tin bằng Python để khởi động Overlay Admin Panel:</p>
              <code className="block bg-slate-900 text-white font-mono text-xs p-3 rounded-xl border border-slate-800">python eBot-OnScreenTranslator.py</code>
              <div className="text-xs text-amber-600 dark:text-amber-400 space-y-1 font-medium">
                <p className="flex items-center gap-1.5">
                  <AlertCircle size={14} /> Nhấn phím tắt trên màn hình: <kbd className="bg-slate-200 dark:bg-slate-700 px-1 text-[10px] rounded border border-slate-300">Alt</kbd> + <kbd className="bg-slate-200 dark:bg-slate-700 px-1 text-[10px] rounded border border-slate-300">Shift</kbd> + <kbd className="bg-slate-200 dark:bg-slate-700 px-1 text-[10px] rounded border border-slate-300">C</kbd>
                </p>
                <p className="pl-5 text-[11px] text-slate-500 dark:text-slate-400 font-normal">
                  - Giữ chuột trái và kéo vẽ hình chữ nhật bao quanh đoạn chữ muốn dịch.<br />
                  - Bản dịch hiển thị đè lên, bạn có thể <strong>nhấp kéo thả để di chuyển</strong> hoặc nhấn nút <strong>✕</strong> để tắt riêng từng bản dịch!
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Code expansion container */}
      <div className="space-y-3">
        <button 
          onClick={() => setShowCode(!showCode)}
          className="w-full text-center py-2.5 border border-dashed border-slate-250 dark:border-slate-700 rounded-xl text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 font-semibold text-xs tracking-wider transition-all"
        >
          {showCode ? "ẨN CHI TIẾT MÃ NGUỒN (HIDE SCRIPT)" : "XEM CHI TIẾT MÃ NGUỒN SCRIPT PYTHON (VIEW FULL SCRIPT)"}
        </button>

        {showCode && (
          <div className="relative">
            <pre className="p-4 bg-slate-900 text-white rounded-2xl text-xs font-mono overflow-auto max-h-[400px] border border-slate-800 scrollbar-thin">
              {pythonScript || "Đang tải mã nguồn..."}
            </pre>
            <button 
              onClick={handleCopyCode}
              className="absolute top-3 right-3 p-2 bg-slate-800 border border-slate-700 hover:bg-slate-700 text-white rounded-lg transition-colors"
              title="Copy code"
            >
              {copied ? <Check size={16} className="text-green-500" /> : <Copy size={16} />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
