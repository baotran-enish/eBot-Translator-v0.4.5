import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { translateBulk, GlossaryItem } from './gemini';

export async function processDocxOriginal(file: File, sourceLang: string, targetLang: string, rules?: string, onProgress?: (p: number) => void, glossary?: GlossaryItem[]): Promise<Blob> {
  const zip = await JSZip.loadAsync(file);
  const wordFilesRegex = /^word\/(document|header\d+|footer\d+|footnotes|endnotes|drawings\/drawing\d+)\.xml$/;
  const wordFiles = Object.keys(zip.files).filter(name => wordFilesRegex.test(name));
  
  const stringsToTranslate: string[] = [];
  const xmlMap = new Map<string, string>();
  const placeholderMap = new Map<string, string[]>();

  const escapeXml = (str: string) => str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const cleanXml = (xml: string) => {
    return xml
      .replace(/\u3000/g, ' ')
      .replace(/<w:rsidR[^>]*="[^"]*"/g, '')
      .replace(/<w:rsidRPr[^>]*="[^"]*"/g, '')
      .replace(/<w:rsidRP[^>]*="[^"]*"/g, '')
      .replace(/<w:rsidRDefault[^>]*="[^"]*"/g, '')
      .replace(/<w:proofErr[^>]*\/>/g, '')
      .replace(/<w:noBreakHyphen\/>/g, '')
      .replace(/<w:lang[^>]*\/>/g, '')
      .replace(/<w:lastRenderedPageBreak\/>/g, '')
      .replace(/<w:bookmarkStart[^>]*\/>/g, '')
      .replace(/<w:bookmarkEnd[^>]*\/>/g, '');
  };

  for (const wordFile of wordFiles) {
    let xml = await zip.file(wordFile)?.async('string');
    if (xml) {
      if (wordFile.includes('document.xml') || wordFile.includes('header') || wordFile.includes('footer')) {
        xml = cleanXml(xml);
      }
      
      const fileParas: {id: string, original: string}[] = [];
      let textIdx = 0;
      
      // Extract texts by paragraph to fix split word issues which occur frequently in tables
      const replacedXml = xml.replace(/<(w:p|a:p)(>| [^>]*>)(.*?)<\/\1>/gs, (match, pTag, pAttrs, content) => {
        const tRegex = /<([aw]:t)(>| [^>]*>)(.*?)<\/\1>/gs;
        const tMatches = Array.from(content.matchAll(tRegex));
        if (tMatches.length === 0) return match;

        let fullText = "";
        for (const m of tMatches) {
            fullText += m[3];
        }

        const unescaped = fullText
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .normalize('NFKC');
            
        const text = unescaped.trim();
        // Skip translating if it's empty or just symbols/numbers
        if (!text || text.match(/^[\d\s\.,_]+$/)) return match;

        stringsToTranslate.push(text);
        
        const placeholderId = `___P_${wordFile.replace(/\//g, '_')}_${textIdx++}___`;
        
        // Put the placeholder into the first text run, and clear the rest
        let isFirst = true;
        const newContent = content.replace(tRegex, (tMatch: string, tTag: string, tAttrs: string, tContent: string) => {
            if (isFirst) {
                isFirst = false;
                let newAttrs = tAttrs;
                if (!newAttrs.includes('xml:space="preserve"')) {
                    if (newAttrs === '>') newAttrs = ' xml:space="preserve">';
                    else newAttrs = newAttrs.slice(0, -1) + ' xml:space="preserve">';
                }
                return `<${tTag}${newAttrs}${placeholderId}</${tTag}>`;
            } else {
                return `<${tTag}${tAttrs}</${tTag}>`;
            }
        });
        
        fileParas.push({ id: placeholderId, original: text });
        return `<${pTag}${pAttrs}${newContent}</${pTag}>`;
      });

      xmlMap.set(wordFile, replacedXml);
      placeholderMap.set(wordFile, fileParas as any);
    }
  }

  const uniqueStrings = Array.from(new Set(stringsToTranslate));
  if (uniqueStrings.length > 0) {
    const maxCharsPerChunk = 4000;
    const translatedMap = new Map<string, string>();
    const tasks: string[][] = [];
    let currentChunk: string[] = [];
    let currentChars = 0;

    for (const s of uniqueStrings) {
      if (currentChars + s.length > maxCharsPerChunk || currentChunk.length >= 100) {
        tasks.push(currentChunk);
        currentChunk = [];
        currentChars = 0;
      }
      currentChunk.push(s);
      currentChars += s.length;
    }
    if (currentChunk.length > 0) tasks.push(currentChunk);

    let completed = 0;
    const processBatch = async (chunk: string[]) => {
      const translated = await translateBulk(chunk, sourceLang, targetLang, rules, glossary);
      chunk.forEach((s, idx) => {
        let t = translated[idx] || s;
        t = t.replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
        translatedMap.set(s, t);
      });
      completed += chunk.length;
      if (onProgress) onProgress(Math.floor((completed / uniqueStrings.length) * 100));
    };

    const concurrency = 4;
    for (let i = 0; i < tasks.length; i += concurrency) {
      await Promise.all(tasks.slice(i, i + concurrency).map(processBatch));
    }
    if (onProgress) onProgress(100);

    for (const [name, replaced] of xmlMap.entries()) {
      const paras = placeholderMap.get(name) as any as {id: string, original: string}[] || [];
      let finalXml = replaced;
      paras.forEach((p) => {
        const translated = translatedMap.get(p.original) || p.original;
        finalXml = finalXml.replace(p.id, escapeXml(translated));
      });
      zip.file(name, finalXml);
    }
  }

  return await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

export async function processPptxOriginal(file: File, sourceLang: string, targetLang: string, rules?: string, onProgress?: (p: number) => void, glossary?: GlossaryItem[]): Promise<Blob> {
  const zip = await JSZip.loadAsync(file);
  const pptFilesRegex = /^ppt\/(slides|notesSlides|slideMasters|slideLayouts)\/(slide|notesSlide|slideMaster|slideLayout)\d+\.xml$/;
  const pptFiles = Object.keys(zip.files).filter(name => pptFilesRegex.test(name));
  
  const stringsToTranslate: string[] = [];
  const xmlMap = new Map<string, string>();
  const placeholderMap = new Map<string, string[]>();

  const escapeXml = (str: string) => str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  for (const pptFile of pptFiles) {
    let xml = await zip.file(pptFile)?.async('string');
    if (xml) {
      xml = xml.replace(/\u3000/g, ' ');
      
      const fileParas: {id: string, original: string}[] = [];
      let textIdx = 0;
      
      const replacedXml = xml.replace(/<a:p(>| [^>]*>)(.*?)<\/a:p>/gs, (match, pAttrs, content) => {
        const tRegex = /<a:t(>| [^>]*>)(.*?)<\/a:t>/gs;
        const tMatches = Array.from(content.matchAll(tRegex));
        if (tMatches.length === 0) return match;

        let fullText = "";
        for (const m of tMatches) {
            fullText += m[2];
        }

        const unescaped = fullText
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .normalize('NFKC');
            
        const text = unescaped.trim();
        if (!text || text.match(/^[\d\s\.,_]+$/)) return match;

        stringsToTranslate.push(text);
        
        const placeholderId = `___P_${pptFile.replace(/\//g, '_')}_${textIdx++}___`;
        
        let isFirst = true;
        const newContent = content.replace(tRegex, (tMatch: string, tAttrs: string, tContent: string) => {
            if (isFirst) {
                isFirst = false;
                return `<a:t${tAttrs}${placeholderId}</a:t>`;
            } else {
                return `<a:t${tAttrs}</a:t>`;
            }
        });
        
        fileParas.push({ id: placeholderId, original: text });
        return `<a:p${pAttrs}${newContent}</a:p>`;
      });

      xmlMap.set(pptFile, replacedXml);
      placeholderMap.set(pptFile, fileParas as any);
    }
  }

  const uniqueStrings = Array.from(new Set(stringsToTranslate));
  if (uniqueStrings.length > 0) {
    const maxChars = 4000;
    const translatedMap = new Map<string, string>();
    const chunks: string[][] = [];
    let curChunk: string[] = [];
    let curChars = 0;

    for (const s of uniqueStrings) {
      if (curChars + s.length > maxChars || curChunk.length >= 100) {
        chunks.push(curChunk);
        curChunk = [];
        curChars = 0;
      }
      curChunk.push(s);
      curChars += s.length;
    }
    if (curChunk.length > 0) chunks.push(curChunk);

    let comp = 0;
    const batch = async (c: string[]) => {
      const trans = await translateBulk(c, sourceLang, targetLang, rules, glossary);
      c.forEach((s, i) => {
        let t = trans[i] || s;
        t = t.replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
        translatedMap.set(s, t);
      });
      comp += c.length;
      if (onProgress) onProgress(Math.floor((comp / uniqueStrings.length) * 100));
    };

    const limit = 4;
    for (let i = 0; i < chunks.length; i += limit) {
      await Promise.all(chunks.slice(i, i + limit).map(batch));
    }
    if (onProgress) onProgress(100);

    for (const [path, replaced] of xmlMap.entries()) {
      const paras = placeholderMap.get(path) as any as {id: string, original: string}[] || [];
      let final = replaced;
      paras.forEach((p) => {
        const trans = translatedMap.get(p.original) || p.original;
        final = final.replace(p.id, escapeXml(trans));
      });
      zip.file(path, final);
    }
  }

  return await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

export async function processOdtOriginal(file: File, sourceLang: string, targetLang: string, rules?: string, onProgress?: (p: number) => void, glossary?: GlossaryItem[]): Promise<Blob> {
  const zip = await JSZip.loadAsync(file);
  const contentXml = await zip.file('content.xml')?.async('string');
  if(!contentXml) throw new Error("Invalid odt file structure");

  const regex = /<text:p(?:.*?)>(.*?)<\/text:p>/g;
  let match;
  const stringsToTranslate = [];
  
  while ((match = regex.exec(contentXml)) !== null) {
    let text = match[1];
    // Remove if containing other tags
    if(text && text.trim().length > 0 && !text.includes('<')) {
      text = text.normalize('NFKC');
      stringsToTranslate.push(text);
    }
  }

  const uniqueStrings = Array.from(new Set(stringsToTranslate));
  if (uniqueStrings.length > 0) {
    const maxCharsPerChunk = 5000;
    const translatedUnique: string[] = new Array(uniqueStrings.length);
    
    const concurrencyLimit = 5;
    const tasks: number[] = [];
    
    let currentChunkStart = 0;
    let currentChunkChars = 0;
    let currentChunkSize = 0;

    for (let i = 0; i < uniqueStrings.length; i++) {
      currentChunkChars += uniqueStrings[i].length;
      currentChunkSize++;
      
      if (currentChunkChars >= maxCharsPerChunk || currentChunkSize >= 300 || i === uniqueStrings.length - 1) {
        tasks.push(currentChunkStart);
        currentChunkStart = i + 1;
        currentChunkChars = 0;
        currentChunkSize = 0;
      }
    }

    let completedStrings = 0;
    const processBatch = async (startIndex: number) => {
      const taskIdx = tasks.indexOf(startIndex);
      const nextTaskStart = taskIdx < tasks.length - 1 ? tasks[taskIdx + 1] : uniqueStrings.length;
      
      const chunk = uniqueStrings.slice(startIndex, nextTaskStart);
      const translatedChunk = await translateBulk(chunk, sourceLang, targetLang, rules, glossary);
      for (let j = 0; j < translatedChunk.length; j++) {
        translatedUnique[startIndex + j] = translatedChunk[j];
      }
      completedStrings += chunk.length;
      if (onProgress) onProgress(Math.floor((completedStrings / uniqueStrings.length) * 100));
    };

    for (let i = 0; i < tasks.length; i += concurrencyLimit) {
      const currentTasks = tasks.slice(i, i + concurrencyLimit);
      await Promise.all(currentTasks.map(processBatch));
    }
    if (onProgress) onProgress(100);

    const transMap = new Map();
    uniqueStrings.forEach((s, idx) => {
      const translated = translatedUnique[idx] || s;
      const sanitized = translated.replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
      transMap.set(s, sanitized);
    });

    const newContentXml = contentXml.replace(/<text:p([^>]*)>(.*?)<\/text:p>/gs, (fullMatch, attrs, p2) => {
      if(p2 && p2.trim().length > 0 && !p2.includes('<') && transMap.has(p2)) {
          const translatedText = transMap.get(p2);
          const escaped = translatedText
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
          return `<text:p${attrs}>${escaped}</text:p>`;
      }
      return fullMatch;
    });
    zip.file('content.xml', newContentXml);
  }

  const content = await zip.generateAsync({
    type: "blob", 
    compression: "DEFLATE",
    compressionOptions: { level: 6 }
  });
  return content;
}

export async function processXlsxOriginal(file: File, sourceLang: string, targetLang: string, rules?: string, onProgress?: (p: number) => void, glossary?: GlossaryItem[]): Promise<Blob> {
  const ExcelJS = await import('exceljs');
  const ExcelJSWorkbook = ExcelJS.Workbook || (ExcelJS as any).default?.Workbook;
  const workbook = new ExcelJSWorkbook();
  const arrayBuffer = await file.arrayBuffer();
  await workbook.xlsx.load(arrayBuffer);

  const stringsToTranslateSet = new Set<string>();

  // Helper to extract clean string value from a cell, skipping formulas and calculations to protect integrity
  function getCellStringValue(cell: any): string {
    if (!cell || cell.value === null || cell.value === undefined) return '';
    // Skip formulas
    if (cell.type === 4 || (cell.value && typeof cell.value === 'object' && 'formula' in cell.value)) {
      return '';
    }
    if (typeof cell.value === 'string') {
      return cell.value;
    }
    if (typeof cell.value === 'object') {
      if ('richText' in cell.value && Array.isArray(cell.value.richText)) {
        return cell.value.richText.map((rt: any) => rt.text || '').join('');
      }
      if ('text' in cell.value) {
        return (cell.value.text || '').toString();
      }
    }
    return '';
  }

  // First pass: collect all translatable strings across all sheets
  workbook.worksheets.forEach((worksheet) => {
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const text = getCellStringValue(cell).trim();
        // Skip translating if it is empty, numbers, or only standard symbols
        if (text && !text.match(/^[\d\s\.,_★\-\/:%()]+$/)) {
          stringsToTranslateSet.add(text);
        }
      });
    });
  });

  const uniqueStrings = Array.from(stringsToTranslateSet);
  const transMap = new Map<string, string>();

  if (uniqueStrings.length > 0) {
    const maxCharsPerChunk = 4000;
    const tasks: string[][] = [];
    let currentChunk: string[] = [];
    let currentChars = 0;

    for (const s of uniqueStrings) {
      if (currentChars + s.length > maxCharsPerChunk || currentChunk.length >= 100) {
        tasks.push(currentChunk);
        currentChunk = [];
        currentChars = 0;
      }
      currentChunk.push(s);
      currentChars += s.length;
    }
    if (currentChunk.length > 0) tasks.push(currentChunk);

    let completed = 0;
    const processBatch = async (chunk: string[]) => {
      const translated = await translateBulk(chunk, sourceLang, targetLang, rules, glossary);
      chunk.forEach((s, idx) => {
        let t = translated[idx] || s;
        // Clean up invalid XML characters
        t = t.replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
        transMap.set(s, t);
      });
      completed += chunk.length;
      if (onProgress) onProgress(Math.floor((completed / uniqueStrings.length) * 100));
    };

    const concurrency = 4;
    for (let i = 0; i < tasks.length; i += concurrency) {
      await Promise.all(tasks.slice(i, i + concurrency).map(processBatch));
    }
    if (onProgress) onProgress(100);
  }

  // Second pass: iterate worksheets backwards, find rows needing translation, insert row below, and write translation with styling
  workbook.worksheets.forEach((worksheet) => {
    const originalRowCount = worksheet.rowCount;
    for (let r = originalRowCount; r >= 1; r--) {
      const row = worksheet.getRow(r);
      let needsTranslation = false;

      // Scan row to see if any cell needs translation
      row.eachCell({ includeEmpty: false }, (cell) => {
        const val = getCellStringValue(cell).trim();
        if (val && transMap.has(val)) {
          needsTranslation = true;
        }
      });

      if (needsTranslation) {
        const nextRowNum = r + 1;
        worksheet.insertRow(nextRowNum, []);
        const nextRow = worksheet.getRow(nextRowNum);
        
        // Match height if original row had custom height
        if (row.height) {
          nextRow.height = row.height;
        }

        // Copy and translate original cells to nextRow
        row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
          const val = getCellStringValue(cell).trim();
          const nextCell = nextRow.getCell(colNumber);

          if (val && transMap.has(val)) {
            const translatedText = transMap.get(val) || val;
            nextCell.value = translatedText;
          }

          // Apply gorgeous matching layouts
          nextCell.alignment = cell.alignment;
          nextCell.border = cell.border;
          nextCell.fill = cell.fill;
          nextCell.numFmt = cell.numFmt;

          // Apply specific formatting to the cell:
          // - blue color
          // - italic font style
          // - original size
          // - original bold (if any)
          const origFont = cell.font || {};
          nextCell.font = {
            name: origFont.name,
            size: origFont.size,
            bold: origFont.bold,
            italic: true,
            color: { argb: 'FF0000FF' } // Vivid Blue color
          };
        });
      }
    }
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

