import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import fs from 'fs';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  app.get("/api/skill/glossary", (req, res) => {
    try {
      const filePath = path.join(process.cwd(), "skill", "Glossary", "japan_anime_game_company_glossary.txt");
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, "utf-8");
        res.json({ content });
      } else {
        res.status(404).json({ error: "Predefined glossary file not found" });
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/skill/rules", (req, res) => {
    try {
      const filePath = path.join(process.cwd(), "skill", "Translation Rules and Context", "japan_anime_game_company_rules.txt");
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, "utf-8");
        res.json({ content });
      } else {
        res.status(404).json({ error: "Predefined rules file not found" });
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/onscreen/script", (req, res) => {
    try {
      const filePath = path.join(process.cwd(), "eBot-OnScreenTranslator.py");
      if (fs.existsSync(filePath)) {
        res.setHeader('Content-Disposition', 'attachment; filename=eBot-OnScreenTranslator.py');
        res.setHeader('Content-Type', 'text/plain');
        fs.createReadStream(filePath).pipe(res);
      } else {
        res.status(404).json({ error: "Script file not found" });
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/translate-image", async (req: any, res: any) => {
    try {
      const { image, mimeType, sourceLang, targetLang, rules, glossary, apiKey } = req.body;
      const apiKeyValue = apiKey || process.env.GEMINI_API_KEY;
      if (!apiKeyValue) {
        return res.status(400).json({ error: "Gemini API key is required. Please set it in Settings/Secrets." });
      }

      if (!image) {
        return res.status(400).json({ error: "Image data is required" });
      }

      const ai = new GoogleGenAI({
        apiKey: apiKeyValue,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const sourceLangName = sourceLang === 'ja' ? 'Japanese' : 'Vietnamese';
      const targetLangName = targetLang === 'ja' ? 'Japanese' : 'Vietnamese';

      const glossaryString = glossary?.length 
        ? `\n\nUse the following specialized terms (Glossary):\n${glossary.map((g: any) => `- ${g.term}: ${g.translation}${g.note ? ` (${g.note})` : ''}`).join('\n')}`
        : '';
        
      const ruleContext = rules && rules.trim() ? `\n\nAdditional rules and context:\n${rules}` : '';

      const prompt = `You are an expert game localizer, typesetter and OCR engine.
We are translating screenshot images (texts in Japanese or English) from an Anime Game to ${targetLangName}.

Task:
1. Detect all readable Japanese or English text areas (lines or blocks) in the uploaded image.
2. For each detected text area:
   - Extract the exact text in the original language as "originalText".
   - Translate it to ${targetLangName} as "translatedText". Align terms exactly with the Glossary and respect the Translation Rules and Context.
   - Match terms rigorously:
     - Compare original words against Glossary keys and translate them accordingly.
     - Choose a natural, polite, engaging localization tone typical for Japanese Anime Game dialogues, menus, or subtitles.
   - Detect the text's bounding box coordinates as "boundingBox" in the form of [ymin, xmin, ymax, xmax].
     - ymin, xmin (top-left) and ymax, xmax (bottom-right) are integers scaled from 0 to 1000 relative to the image borders. y is height (0 is top, 1000 is bottom), x is width (0 is left, 1000 is right).
     - Make sure the bounding boxes are tight and accurate around each block of text.
   - Estimate the hex color of the original text as "textColor" (e.g., '#FFFFFF' or '#FFCC00').
   - Estimate the hex color of the background immediately underneath/surrounding the text block as "backgroundColor" (e.g. '#25252D' or '#FFFFFF' - this will be used to repaint/inpaint/erase the old text!).
   - Detect if the font style is bold/heavy in the original image as "isBold" (boolean).
   - Detect if the text clearly has a distinctive stroke, shadow-outline, or border in the original image as "hasOutline" (boolean).

Please respond ONLY with JSON matching the response schema.

${glossaryString}
${ruleContext}
`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: [
          {
            inlineData: {
              mimeType: mimeType || "image/png",
              data: image,
            },
          },
          {
            text: prompt,
          },
        ],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              blocks: {
                type: Type.ARRAY,
                description: "Array of detected OCR and translated text blocks",
                items: {
                  type: Type.OBJECT,
                  properties: {
                    originalText: { type: Type.STRING, description: "The original Japanese or English text detected in the image" },
                    translatedText: { type: Type.STRING, description: "The translated text following translation rules and glossary" },
                    boundingBox: {
                      type: Type.ARRAY,
                      description: "The bounding box coordinates [ymin, xmin, ymax, xmax] scaled from 0 to 1000",
                      items: { type: Type.INTEGER }
                    },
                    textColor: { type: Type.STRING, description: "The estimated hex color of the original text" },
                    backgroundColor: { type: Type.STRING, description: "The estimated hex color of the background surrounding the text block to erase/fill over on canvas" },
                    isBold: { type: Type.BOOLEAN, description: "Whether the original font weight is bold" },
                    hasOutline: { type: Type.BOOLEAN, description: "Whether the original text has a clean protective border outline or stroke around the lettering" }
                  },
                  required: ["originalText", "translatedText", "boundingBox", "isBold", "hasOutline"]
                }
              }
            },
            required: ["blocks"]
          }
        }
      });

      const textOutput = response.text || "{}";
      const data = JSON.parse(textOutput);
      res.json(data);
    } catch (error: any) {
      console.error("Image translation server error:", error);
      res.status(500).json({ error: error.message || "Failed to process image translation" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
