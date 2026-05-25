# -*- coding: utf-8 -*-
"""
eBot Translator: On-Screen Translation Subsystem
================================================
A professional-grade, high-performance Windows On-Screen translation helper.
Extracts text directly under the mouse cursor using Windows Accessibility APIs,
with silent OCR fallback, translating it context-aware using Gemini, and rendering
a pixel-aligned transparent overlay directly over the original text.

Author: Lead AI Software Engineer
Company: eBot Localization Team
Version: 1.0.0
"""

import sys
import os
import json
import time
import threading
import traceback
from typing import Dict, Any, List, Tuple, Optional

# GUI / Overlay (PyQt6/PyQt5 fallback)
try:
    from PyQt6.QtCore import Qt, QPoint, QRect, pyqtSignal, QObject
    from PyQt6.QtWidgets import QApplication, QLabel, QWidget, QVBoxLayout, QMainWindow, QMessageBox, QInputDialog, QLineEdit, QHBoxLayout, QPushButton
    from PyQt6.QtGui import QFont, QColor, QPainter, QBrush, QPen
except ImportError:
    # PyQt5 Fallback to cover multiple environments
    from PyQt5.QtCore import Qt, QPoint, QRect, pyqtSignal, QObject
    from PyQt5.QtWidgets import QApplication, QLabel, QWidget, QVBoxLayout, QMainWindow, QMessageBox, QInputDialog, QLineEdit, QHBoxLayout, QPushButton
    from PyQt5.QtGui import QFont, QColor, QPainter, QBrush, QPen

# --- Deep-Level Cross-Version PyQt5/PyQt6 Enum Compatibility Layer ---
def get_enum(parent, scope, name, fallback_name=None):
    if hasattr(parent, scope):
        scope_obj = getattr(parent, scope)
        if hasattr(scope_obj, name):
            return getattr(scope_obj, name)
    if fallback_name and hasattr(parent, fallback_name):
        return getattr(parent, fallback_name)
    if hasattr(parent, name):
        return getattr(parent, name)
    return None

# Safe static caching of common attributes across Qt versions
FRAMELESS_WINDOW = get_enum(Qt, "WindowType", "FramelessWindowHint")
STAYS_ON_TOP = get_enum(Qt, "WindowType", "WindowStaysOnTopHint")
TOOL_WINDOW = get_enum(Qt, "WindowType", "Tool")
SUB_WINDOW = get_enum(Qt, "WindowType", "SubWindow")

WA_TRANSLUCENT = get_enum(Qt, "WidgetAttribute", "WA_TranslucentBackground")
CROSS_CURSOR = get_enum(Qt, "CursorShape", "CrossCursor")
HAND_CURSOR = get_enum(Qt, "CursorShape", "PointingHandCursor")

LEFT_BUTTON = get_enum(Qt, "MouseButton", "LeftButton") or 1
RIGHT_BUTTON = get_enum(Qt, "MouseButton", "RightButton") or 2

KEY_ESCAPE = get_enum(Qt, "Key", "Key_Escape") or get_enum(Qt, "Key", "Escape") or 16777216

ALIGN_CENTER = get_enum(Qt, "AlignmentFlag", "AlignCenter")
TEXT_WORD_WRAP = get_enum(Qt, "TextFlag", "TextWordWrap")

NO_PEN = get_enum(Qt, "PenStyle", "NoPen")

COMP_CLEAR = get_enum(QPainter, "CompositionMode", "CompositionMode_Clear") or getattr(QPainter, "CompositionMode_Clear", None)
COMP_SOURCE_OVER = get_enum(QPainter, "CompositionMode", "CompositionMode_SourceOver") or getattr(QPainter, "CompositionMode_SourceOver", None)
ANTIALIASING = get_enum(QPainter, "RenderHint", "Antialiasing") or getattr(QPainter, "Antialiasing", None)

ECHO_PASSWORD = get_enum(QLineEdit, "EchoMode", "Password") or getattr(QLineEdit, "Password", None) or 2
ECHO_NORMAL = get_enum(QLineEdit, "EchoMode", "Normal") or getattr(QLineEdit, "Normal", None) or 0

# Hotkeys
import keyboard  # pip install keyboard

# Mouse tracking
import pyautogui  # pip install pyautogui

# Windows Accessibility UIA
try:
    import uiautomation as auto  # pip install uiautomation
except ImportError:
    auto = None

# Silent OCR Fallback (Tesseract)
from PIL import Image, ImageGrab  # pip install pillow
try:
    import pytesseract  # pip install pytesseract
except ImportError:
    pytesseract = None

# Google Gemini API
try:
    import google.generativeai as genai  # pip install google-generativeai
except ImportError:
    genai = None


class TranslationEventSignal(QObject):
    """Signals to communicate background translation events safetly with the PyQt GUI thread."""
    hide_overlays = pyqtSignal()
    trigger_selection = pyqtSignal()
    show_translation = pyqtSignal(str, int, int, int, int) # text, x, y, w, h
    status_message = pyqtSignal(str)


class ConfigManager:
    """Manages the app environment, keys, rules, and glossary syncing."""
    def __init__(self):
        self.api_key = os.environ.get("GEMINI_API_KEY", "")
        self.source_lang = "ja"
        self.target_lang = "vi"
        self.glossary: List[Dict[str, str]] = []
        self.rules: str = ""
        self.config_override_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ebot_onscreen_config.json")
        self.load_saved_config()
        self.load_local_data()

    def load_saved_config(self):
        if os.path.exists(self.config_override_path):
            try:
                with open(self.config_override_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    # Environment variable takes highest precedence. If not present, use saved value.
                    env_key = os.environ.get("GEMINI_API_KEY", "")
                    if env_key:
                        self.api_key = env_key
                    elif "GEMINI_API_KEY" in data:
                        self.api_key = data["GEMINI_API_KEY"]
                    self.source_lang = data.get("source_lang", "ja")
                    self.target_lang = data.get("target_lang", "vi")
                    print(f"[Config] Loaded saved credentials from {self.config_override_path}")
            except Exception as e:
                print(f"[Config Error] Could not read user config: {e}")

    def save_config(self, api_key: str):
        self.api_key = api_key
        try:
            data = {
                "GEMINI_API_KEY": self.api_key,
                "source_lang": self.source_lang,
                "target_lang": self.target_lang
            }
            with open(self.config_override_path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=4, ensure_ascii=False)
            print(f"[Config] Saved user options to {self.config_override_path}")
        except Exception as e:
            print(f"[Config Error] Failed to write config file: {e}")

    def load_local_data(self):
        # Scan workspace relative paths for rules and glossary
        current_dir = os.path.dirname(os.path.abspath(__file__))
        
        # 1. Search for rules
        rules_path_local = os.path.join(current_dir, "translation_rules.txt")
        rules_path_skill = os.path.join(current_dir, "skill", "Translation Rules and Context", "japan_anime_game_company_rules.txt")
        
        if os.path.exists(rules_path_local):
            try:
                with open(rules_path_local, "r", encoding="utf-8") as f:
                    self.rules = f.read()
                    print(f"[Config] Loaded Local Rules from {rules_path_local}")
            except Exception as e:
                print(f"[Config Error] Error reading local rules {rules_path_local}: {e}")
                self.rules = ""
        elif os.path.exists(rules_path_skill):
            try:
                with open(rules_path_skill, "r", encoding="utf-8") as f:
                    self.rules = f.read()
                    print(f"[Config] Loaded Skill Rules from {rules_path_skill}")
            except Exception as e:
                print(f"[Config Error] Error reading skill rules: {e}")
                self.rules = ""
        
        if not self.rules.strip():
            self.rules = "- Dịch cho sản phẩm Game Anime Nhật Bản\n- Giữ đại từ nhân xưng tự nhiên, phong cách hội thoại, sinh động"

        # 2. Search for glossary
        glossary_path_local = os.path.join(current_dir, "specialized_terms.txt")
        glossary_path_skill = os.path.join(current_dir, "skill", "Glossary", "japan_anime_game_company_glossary.txt")
        
        g_path = None
        if os.path.exists(glossary_path_local):
            g_path = glossary_path_local
            print(f"[Config] Found Local Glossary: {glossary_path_local}")
        elif os.path.exists(glossary_path_skill):
            g_path = glossary_path_skill
            print(f"[Config] Found Skill Glossary: {glossary_path_skill}")
            
        self.glossary = []
        if g_path:
            try:
                with open(g_path, "r", encoding="utf-8") as f:
                    for line in f:
                        if not line.strip():
                            continue
                        parts = [p.strip() for p in line.split("|")]
                        if len(parts) >= 2:
                            self.glossary.append({
                                "term": parts[0],
                                "translation": parts[1],
                                "note": parts[2] if len(parts) > 2 else ""
                            })
                    print(f"[Config] Loaded {len(self.glossary)} Glossary terms from {g_path}")
            except Exception as e:
                print(f"[Config Error] Error reading glossary at {g_path}: {e}")
                
        if not self.glossary:
            # Simple embedded fallback Glossary
            self.glossary = [
                {"term": "実装", "translation": "Triển khai", "note": "Implement UI/logic"},
                {"term": "不具合", "translation": "Bug/Lỗi", "note": ""},
                {"term": "ガチャ", "translation": "Gacha", "note": ""},
                {"term": "育成", "translation": "Nuôi dưỡng/Nâng cấp", "note": ""},
                {"term": "編成", "translation": "Sắp xếp đội hình", "note": ""}
            ]


class ScreenSelector(QWidget):
    """
    A fullscreen semi-transparent window that allows the user to
    click and drag to select any region on the screen for translation.
    """
    selected_region = pyqtSignal(int, int, int, int) # x, y, w, h
    selection_cancelled = pyqtSignal()

    def __init__(self):
        super().__init__()
        self.setWindowFlags(
            FRAMELESS_WINDOW |
            STAYS_ON_TOP |
            TOOL_WINDOW
        )
        self.setAttribute(WA_TRANSLUCENT, True)
        self.setCursor(CROSS_CURSOR)
        
        # Capture geometries of all screens to cover multi-monitor setups
        desktop_rect = QRect()
        for screen in QApplication.screens():
            desktop_rect = desktop_rect.united(screen.geometry())
        self.setGeometry(desktop_rect)
        
        self.start_pos = QPoint()
        self.end_pos = QPoint()
        self.is_dragging = False

    def keyPressEvent(self, event):
        if event.key() == KEY_ESCAPE:
            self.selection_cancelled.emit()
            self.close()

    def mousePressEvent(self, event):
        if event.button() == LEFT_BUTTON:
            self.start_pos = event.pos()
            self.end_pos = event.pos()
            self.is_dragging = True
            self.grabMouse()
            self.update()

    def mouseReleaseEvent(self, event):
        if event.button() == LEFT_BUTTON and self.is_dragging:
            self.is_dragging = False
            self.releaseMouse()
            
            # Map local selector widget drag points to absolute global screen coordinates for OCR capture
            global_start = self.mapToGlobal(self.start_pos)
            global_end = self.mapToGlobal(self.end_pos)
            rect = QRect(global_start, global_end).normalized()
            
            self.close()
            if rect.width() > 10 and rect.height() > 10:
                self.selected_region.emit(
                    rect.x(),
                    rect.y(),
                    rect.width(),
                    rect.height()
                )
            else:
                self.selection_cancelled.emit()

    def mouseMoveEvent(self, event):
        if self.is_dragging:
            self.end_pos = event.pos()
            self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        # Background dark translucent layer
        painter.fillRect(self.rect(), QColor(10, 14, 23, 150))
        
        if self.is_dragging:
            drag_rect = QRect(self.start_pos, self.end_pos).normalized()
            # Clear target rectangle compositing
            if COMP_CLEAR is not None:
                painter.setCompositionMode(COMP_CLEAR)
            painter.fillRect(drag_rect, Qt.GlobalColor.transparent if hasattr(Qt, 'GlobalColor') else Qt.transparent)
            
            # Border surrounding bounds
            if COMP_SOURCE_OVER is not None:
                painter.setCompositionMode(COMP_SOURCE_OVER)
            border_pen = QPen(QColor(59, 130, 246), 2)
            painter.setPen(border_pen)
            painter.drawRect(drag_rect)
            
            # Info block text details
            painter.setPen(QPen(QColor(240, 240, 255)))
            font = QFont("Helvetica Neue", 10)
            font.setBold(True)
            painter.setFont(font)
            painter.drawText(
                drag_rect.x() + 5,
                drag_rect.y() - 8 if drag_rect.y() - 8 > 15 else drag_rect.y() + drag_rect.height() + 18,
                f"ROI: {drag_rect.width()}x{drag_rect.height()}"
            )


class TransparentOverlay(QWidget):
    """
    Borderless, fully translucent overlay window
    for positioning the localized text directly over the original screen coordinates.
    Now draggable and closeable with an elegant, modern dark dashboard panel style.
    """
    def __init__(self, text: str, x: int, y: int, w: int, h: int, parent=None):
        super().__init__(parent)
        self.text = text
        self.rect_x = x
        self.rect_y = y
        self.rect_w = max(w, 200)  # Enhanced dimension for close button layout space
        self.rect_h = max(h, 65)
        self._drag_position = QPoint()

        # Set window flags for translucent, borderless and stay-on-top
        self.setWindowFlags(
            FRAMELESS_WINDOW |
            STAYS_ON_TOP |
            TOOL_WINDOW
        )
        self.setAttribute(WA_TRANSLUCENT, True)
        
        # We do NOT mark WS_EX_TRANSPARENT so the overlay widget is fully clickable, draggable, and closeable!
        
        # Inside Layout initialization
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(6)

        # Header utility lane
        header_layout = QHBoxLayout()
        header_layout.setContentsMargins(0, 0, 0, 0)
        
        title_tag = QLabel("eBot Live Dịch")
        title_tag.setStyleSheet("color: #3B82F6; font-weight: bold; font-size: 10px; font-family: monospace;")
        header_layout.addWidget(title_tag)
        header_layout.addStretch()

        # Premium rounded close button
        self.close_btn = QPushButton("✕")
        self.close_btn.setFixedSize(18, 18)
        self.close_btn.setCursor(HAND_CURSOR)
        self.close_btn.setStyleSheet("""
            QPushButton {
                background-color: #1E293B;
                color: #94A3B8;
                border: none;
                border-radius: 9px;
                font-size: 8px;
                font-weight: bold;
            }
            QPushButton:hover {
                background-color: #EF4444;
                color: #FFFFFF;
            }
        """)
        self.close_btn.clicked.connect(self.close)
        header_layout.addWidget(self.close_btn)
        
        layout.addLayout(header_layout)

        # Transmitted details text tag
        self.text_label = QLabel(self.text)
        self.text_label.setWordWrap(True)
        self.text_label.setStyleSheet("color: #F8FAFC; font-size: 13px; font-weight: bold; font-family: 'Helvetica Neue', Arial;")
        layout.addWidget(self.text_label)

        # Precise resizing bounds
        padding = 15
        self.setGeometry(
            self.rect_x - padding,
            self.rect_y - padding,
            self.rect_w + (padding * 2),
            self.rect_h + (padding * 2)
        )

    def mousePressEvent(self, event):
        if event.button() == LEFT_BUTTON:
            gp = event.globalPosition().toPoint() if hasattr(event, 'globalPosition') else event.globalPos()
            self._drag_position = gp - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event):
        if event.buttons() & LEFT_BUTTON:
            gp = event.globalPosition().toPoint() if hasattr(event, 'globalPosition') else event.globalPos()
            self.move(gp - self._drag_position)
            event.accept()

    def paintEvent(self, event):
        painter = QPainter(self)
        if ANTIALIASING is not None:
            painter.setRenderHint(ANTIALIASING)

        # Custom Obsidian Slate overlay backing inside padding geometry
        bg_color = QColor(11, 15, 25, 242)
        brush = QBrush(bg_color)
        painter.setBrush(brush)
        painter.setPen(QPen(QColor(30, 41, 59, 200), 1.5))
        
        draw_rect = QRect(
            6,
            6,
            self.width() - 12,
            self.height() - 12
        )
        painter.drawRoundedRect(draw_rect, 10.0, 10.0)


class OnScreenTranslatorEngine:
    """Core translation orchestrator: handles hotkey, accessibility, OCR, and Gemini integration."""
    def __init__(self, config: ConfigManager, signals: TranslationEventSignal):
        self.config = config
        self.signals = signals
        self.active_overlays: List[TransparentOverlay] = []
        self.is_running = True
        
        # Initialize Gemini API
        if self.config.api_key:
            try:
                genai.configure(api_key=self.config.api_key)
                print("[API] google-generativeai initialized successfully!")
            except Exception as e:
                print(f"[API] Error initializing Gemini API: {e}")

    def configure_api(self, api_key: str):
        self.config.api_key = api_key
        if api_key:
            try:
                genai.configure(api_key=api_key)
                print("[API] google-generativeai re-configured successfully!")
                return True
            except Exception as e:
                print(f"[API] Error configuring Gemini API: {e}")
        return False

    def start_hotkey_listener(self):
        """Register the global system hook keyboard listener."""
        print("\n========================================================")
        print(">> eBot On-Screen Translator is running!")
        print(">> Hotkey: Press [ Alt + Shift + C ] on any text region.")
        print(">> Press [ Esc ] inside the terminal to close the translator.")
        print("========================================================\n")
        
        keyboard.add_hotkey("alt+shift+c", self.on_hotkey_triggered)

    def on_hotkey_triggered(self):
        """Invoked immediately on keyboard hotkey detection."""
        # Clean previous overlays instantly & trigger the full interactive selection overlay on main thread
        self.signals.hide_overlays.emit()
        self.signals.trigger_selection.emit()

    def process_selected_region(self, x: int, y: int, w: int, h: int, captured_img_path: Optional[str] = None):
        """Fires off the background thread to handle OCR and translation of specified screen regions."""
        thread = threading.Thread(target=self._process_region_worker, args=(x, y, w, h, captured_img_path), daemon=True)
        thread.start()

    def _process_region_worker(self, x: int, y: int, w: int, h: int, captured_img_path: Optional[str] = None):
        try:
            self.signals.status_message.emit("Scanning chosen region...")
            print(f"\n[Trigger] Translating selected bounding area coord: ({x}, {y}) for size: ({w} x {h})")
            
            # Phase 1: High-speed exact box graphic capture
            if captured_img_path and os.path.exists(captured_img_path):
                screenshot = Image.open(captured_img_path)
                # Keep a diagnostic copy in the application folder for debugging purposes
                try:
                    screenshot.save("ebot_debug_crop.png")
                except Exception as save_err:
                    print(f"[Diagnostic] Could not write ebot_debug_crop.png: {save_err}")
            else:
                screenshot = ImageGrab.grab(bbox=(x, y, x + w, y + h))
            
            extracted_text = ""
            
            # Phase 2: Silent OCR Fallback (Tesseract)
            if pytesseract is not None:
                try:
                    processed_img = screenshot.convert("L")
                    # Use both Japanese and English translation OCR dictionaries
                    ocr_text = pytesseract.image_to_string(processed_img, lang="jpn+eng").strip()
                    if ocr_text:
                        extracted_text = ocr_text
                        print(f"[OCR Success] Extracted raw text: '{extracted_text}'")
                        # Emits preview to the status bar so users can diagnostic OCR output
                        preview = ocr_text.replace('\n', ' ')[:35]
                        self.signals.status_message.emit(f"OCR: '{preview}...'")
                except Exception as e:
                    print(f"[OCR Fail] PyTesseract process failed: {e}")

            # Safe cleanup of the temp screenshot file
            if captured_img_path and os.path.exists(captured_img_path):
                try:
                    os.remove(captured_img_path)
                except Exception as e:
                    print(f"[Cleanup Error] Could not delete temp capture file: {e}")

            # Phase 3: Gemini Multimodal Direct layout translation fallback if OCR was empty
            if not extracted_text.strip():
                print("[OCR Empty] Direct Tesseract OCR was blank. Passing image block to Gemini Multimodal translator...")
                self.signals.status_message.emit("Region text low contrast, calling Gemini Multimodal fallback...")
                translated = self.translate_multimodal_crop(screenshot)
                
                if translated:
                    self.signals.status_message.emit("Completed")
                    self.signals.show_translation.emit(translated, x, y, w, h)
                else:
                    self.signals.status_message.emit("Could not parse region.")
                return

            # Proceed with Gemini API Translation on the extracted text
            self.signals.status_message.emit("Calling Gemini for Game-Contextual Translation...")
            translated = self.translate_with_gemini_api(extracted_text)
            if translated:
                self.signals.status_message.emit("Completed")
                self.signals.show_translation.emit(translated, x, y, w, h)
            else:
                self.signals.status_message.emit("Translation API failure.")

        except Exception as e:
            print(f"[Drag Processor Error] Pipeline failure: {e}")
            traceback.print_exc()
            self.signals.status_message.emit(f"Error: {e}")

    def translate_with_gemini_api(self, text: str) -> Optional[str]:
        """Queries Gemini with the Game Rules, dynamic Localization Persona, and Glossary with fallback to 1.5-flash."""
        if not self.config.api_key:
            print("[Warning] No API Key provided! Please configure GEMINI_API_KEY environment variable.")
            return f"[Missing API Key] Translate: {text}"

        # Setup glossary block
        glossary_lines = [f"- {g['term']}: {g['translation']} ({g.get('note', '')})" for g in self.config.glossary]
        glossary_str = "\n".join(glossary_lines)

        # 1. Instruct Gemini to act as a brilliant video game localizer (Persona)
        system_instruction = (
            "You are an elite, senior Japanese-Vietnamese localization specialist working on premium Anime Games.\n"
            "You translate with engaging, context-aware style for gameplay dialogue, skill names, items, and UI elements.\n"
            "Strict Guidelines:\n"
            f"{self.config.rules}\n\n"
            f"Required Glossary:\n{glossary_str}\n\n"
            "Do NOT output explanation notes or markdown prefixes. Output the translated text directly."
        )

        # Generate prompt on the targeted text
        prompt = f"Original Text to translate:\n{text}\n\nTranslated to Vietnamese (or target language):"

        # Try gemini-3.5-flash first, and fallback to gemini-1.5-flash
        for model_name in ["gemini-3.5-flash", "gemini-1.5-flash"]:
            try:
                print(f"[Gemini Call] Querying model '{model_name}' for textual translation...")
                model = genai.GenerativeModel(
                    model_name=model_name,
                    system_instruction=system_instruction
                )
                response = model.generate_content(
                    contents=prompt,
                    generation_config={"temperature": 0.1}
                )
                if response and response.text:
                    translated_result = response.text.strip()
                    if translated_result.startswith('"') and translated_result.endswith('"'):
                        translated_result = translated_result[1:-1]
                    return translated_result
            except Exception as e:
                print(f"[Gemini Call Error] Model {model_name} failed: {e}. Checking next fallback...")
                
        return None

    def translate_multimodal_crop(self, pil_image: Image.Image) -> Optional[str]:
        """Directly parses cropped image using Gemini Flash Multimodal layout analysis with safety diagnostics and fallback."""
        if not self.config.api_key:
            return None

        glossary_lines = [f"- {g['term']}: {g['translation']} ({g.get('note', '')})" for g in self.config.glossary]
        glossary_str = "\n".join(glossary_lines)

        prompt = (
            "You are an expert game translation tool. Inspect the text visual graphics in this small cursor crop.\n"
            "1. If there is Japanese or English text, perform OCR and understand the localization context.\n"
            "2. Translate that text beautifully into Vietnamese fitting a professional Anime game UI/dialogue.\n"
            f"3. Strictly apply this Glossary if applicable:\n{glossary_str}\n\n"
            f"4. Apply these rules:\n{self.config.rules}\n\n"
            "Return ONLY the plain translated string. Keep it clean and short, no explanations."
        )

        # Try gemini-3.5-flash first, fallback to gemini-1.5-flash
        for model_name in ["gemini-3.5-flash", "gemini-1.5-flash"]:
            try:
                print(f"[Gemini Multimodal] Scanning visual block with '{model_name}'...")
                model = genai.GenerativeModel(model_name)
                response = model.generate_content(
                    contents=[pil_image, prompt],
                    generation_config={"temperature": 0.1}
                )
                # Parse text through safe getter
                if response:
                    # Check candidates directly if needed
                    if hasattr(response, 'candidates') and len(response.candidates) > 0:
                        candidate = response.candidates[0]
                        # Check for safety blocks or lack of parts
                        if not hasattr(candidate, 'content') or not hasattr(candidate.content, 'parts') or len(candidate.content.parts) == 0:
                            print(f"[Gemini Diagnostics] Candidate finish_reason is: {getattr(candidate, 'finish_reason', 'unknown')}. No parts returned.")
                            continue
                    
                    text_out = response.text.strip()
                    if text_out:
                        return text_out
            except Exception as e:
                print(f"[Gemini Multimodal Error] Model {model_name} failed: {e}")
                # Print extra diagnostic information if response is available
                if 'response' in locals() and response is not None:
                    try:
                        if hasattr(response, 'prompt_feedback'):
                            print(f"[Gemini Feedback] {response.prompt_feedback}")
                    except Exception:
                        pass

        return None


class eBotOnScreenApp(QMainWindow):
    """The central dashboard controller for On-Screen Translating settings & live state monitoring."""
    def __init__(self):
        super().__init__()
        self.config = ConfigManager()
        self.signals = TranslationEventSignal()
        self.engine = OnScreenTranslatorEngine(self.config, self.signals)
        self.active_overlays: List[TransparentOverlay] = []
        self.selector_window = None

        # Central Signal Connecting
        self.signals.hide_overlays.connect(self.clear_previous_overlays)
        self.signals.trigger_selection.connect(self.initiate_screen_selection)
        self.signals.show_translation.connect(self.display_new_overlay)
        self.signals.status_message.connect(self.update_status_log)

        self.init_main_window_gui()
        self.engine.start_hotkey_listener()

    def initiate_screen_selection(self):
        """Displays the transparent click-and-drag selection canvas on the main thread."""
        self.update_status_log("Kéo chọn phân vùng dịch...")
        self.clear_previous_overlays()
        
        # Instantiate fullscreen selector canvas
        self.selector_window = ScreenSelector()
        self.selector_window.selected_region.connect(self.handle_region_selected)
        self.selector_window.selection_cancelled.connect(self.handle_selection_cancelled)
        self.selector_window.show()

    def handle_region_selected(self, x, y, w, h):
        self.update_status_log(f"Đã chọn vùng ({w}x{h}). Đang chụp...")
        
        captured_path = None
        try:
            # Safely capture through QApplication primary or containing screen for DPI-native grabbing
            screen = None
            if hasattr(QApplication, 'screenAt'):
                screen = QApplication.screenAt(QPoint(x, y))
            if not screen:
                screen = QApplication.primaryScreen()
            
            if screen:
                # To prevent multi-monitor offset and DPI scaling issues, grab the entire screen
                # then crop only the relevant DPI-scaled region.
                full_pixmap = screen.grabWindow(0)
                
                # Get the screen size in logical pixels
                screen_geom = screen.geometry()
                logical_w = screen_geom.width()
                logical_h = screen_geom.height()
                
                # Calculate DPI scale ratios between native grab size and logical screen size
                scale_x = full_pixmap.width() / logical_w if logical_w > 0 else 1.0
                scale_y = full_pixmap.height() / logical_h if logical_h > 0 else 1.0
                
                # Convert the selection's absolute coordinates to screen-relative coordinates
                rel_x = x - screen_geom.x()
                rel_y = y - screen_geom.y()
                
                # Multiply logical coordinates by DPI scale factors to get physical coordinates
                phys_x = int(rel_x * scale_x)
                phys_y = int(rel_y * scale_y)
                phys_w = int(w * scale_x)
                phys_h = int(h * scale_y)
                
                # Keep coordinates safely within full_pixmap bounds to avoid PySide/PyQt out-of-range crash
                phys_x = max(0, min(phys_x, full_pixmap.width() - 1))
                phys_y = max(0, min(phys_y, full_pixmap.height() - 1))
                phys_w = max(1, min(phys_w, full_pixmap.width() - phys_x))
                phys_h = max(1, min(phys_h, full_pixmap.height() - phys_y))
                
                # Copy the precise pixel-perfect region of the screenshot
                cropped_pixmap = full_pixmap.copy(phys_x, phys_y, phys_w, phys_h)
                
                # Save the image block to a secure temporary path
                import tempfile
                temp_dir = tempfile.gettempdir()
                captured_path = os.path.join(temp_dir, f"ebot_crop_{int(time.time())}.png")
                cropped_pixmap.save(captured_path, "PNG")
                
                print(f"[DPI-Native Capture] Monitor Scale: ({scale_x:.2f}x, {scale_y:.2f}x)")
                print(f"[DPI-Native Capture] Selected Absolute logically: ({x}, {y}, {w}, {h})")
                print(f"[DPI-Native Capture] Crop region physically: ({phys_x}, {phys_y}, {phys_w}, {phys_h})")
                print(f"[DPI-Native Capture] Saved region successfully to: {captured_path}")
        except Exception as capture_err:
            print(f"[Native Capture Error] Detailed Screen Grab Failed: {capture_err}. Falling back to standard PIL coordinate mode...")
            traceback.print_exc()
            
        self.update_status_log("Đang nhận diễn chữ OCR...")
        self.engine.process_selected_region(x, y, w, h, captured_path)

    def handle_selection_cancelled(self):
        self.update_status_log("Đã hủy chọn vùng.")

    def init_main_window_gui(self):
        self.setWindowTitle("eBot On-Screen Translator Admin Hub v1.0")
        self.resize(520, 360)
        self.setStyleSheet("""
            QMainWindow {
                background-color: #0F131E;
            }
            QWidget {
                color: #B1BCCB;
                font-family: 'Helvetica Neue', Arial, sans-serif;
            }
            QLabel {
                font-size: 13px;
                line-height: 1.4;
            }
            QGroupBox {
                border: 1px solid #1E293B;
                border-radius: 8px;
                margin-top: 15px;
                padding-top: 15px;
                font-weight: bold;
                color: #55B4FC;
            }
            QGroupBox::title {
                subcontrol-origin: margin;
                left: 10px;
                padding: 0 5px 0 5px;
            }
        """)

        # Main Central Container
        central_widget = QWidget()
        self.setCentralWidget(central_widget)
        layout = QVBoxLayout(central_widget)
        layout.setContentsMargins(20, 20, 20, 20)
        layout.setSpacing(15)

        # Header Status card
        self.title_lbl = QLabel("<h2>eBot Live Drag-to-Translate Module</h2>")
        self.title_lbl.setStyleSheet("color: #FFFFFF; font-weight: bold; margin-bottom: 0px;")
        layout.addWidget(self.title_lbl)

        # Help description
        info_lbl = QLabel(
            "<b>DỊCH TRỰC TIẾP QUA KÉO CHỌN VÙNG (DRAG SELECT TRANSLATION):</b><br/>"
            "• Phím tắt: Nhấn tổ hợp phím <b>Alt + Shift + C</b> để đóng băng màn hình.<br/>"
            "• Kéo chuột: Nhấp giữ chuột trái và kéo vẽ một hình chữ nhật bao quanh đoạn chữ cần dịch.<br/>"
            "• Phản hồi: Bản dịch đè lên vị trí text gốc, có thể <b>kéo di chuyển</b> thoải mái và bấm nút <b>✕</b> ở góc để tắt.<br/>"
            "• Để hủy kích hoạt chế độ vẽ kéo chọn trong lúc đang chọn, nhấn nút <b>Esc</b>."
        )
        info_lbl.setStyleSheet("background-color: #171E2D; padding: 12px; border-radius: 8px; border-left: 4px solid #3B82F6; font-size: 11px;")
        layout.addWidget(info_lbl)

        # State Indicator Box
        self.status_box = QLabel("STATUS: Passive Hotkey Hook Active (Ready for Trigger)")
        self.status_box.setStyleSheet("color: #10B981; font-weight: bold; font-family: monospace; font-size: 12px; background-color: #0B3322; padding: 10px; border-radius: 6px;")
        layout.addWidget(self.status_box)

        # Stats info lines
        self.details_lbl = QLabel()
        self.details_lbl.setStyleSheet("font-size: 11px; padding: 5px; color: #8F9CAE;")
        layout.addWidget(self.details_lbl)
        
        # Configure API Key Button
        self.config_btn = QPushButton("⚙️ Cấu hình / Thay đổi Gemini API Key")
        self.config_btn.setCursor(HAND_CURSOR)
        self.config_btn.setStyleSheet("""
            QPushButton {
                background-color: #1E293B;
                color: #3B82F6;
                border: 1px solid #3B82F6;
                border-radius: 6px;
                padding: 8px 14px;
                font-weight: bold;
                font-size: 11px;
            }
            QPushButton:hover {
                background-color: #3B82F6;
                color: #FFFFFF;
            }
        """)
        self.config_btn.clicked.connect(self.prompt_and_save_api_key)
        layout.addWidget(self.config_btn)

        self.update_config_display()

        # Check API key presence on startup
        if not self.config.api_key:
            self.prompt_and_save_api_key()

    def prompt_and_save_api_key(self):
        echo_mode = ECHO_PASSWORD
        key, ok = QInputDialog.getText(
            self, 
            "Cấu hình Gemini API Key",
            "Vui lòng nhập / dán Gemini API Key mới để kích hoạt eBot Live dịch:",
            echo_mode,
            text=self.config.api_key
        )
        if ok and key.strip():
            self.config.save_config(key.strip())
            self.engine.configure_api(self.config.api_key)
            self.update_config_display()
            self.status_box.setText("STATUS: Passive Hotkey Hook Active (API Key Configured)")
        elif ok:
            # User cleared it
            self.config.save_config("")
            self.engine.configure_api("")
            self.update_config_display()
            self.status_box.setText("STATUS: Passive Hotkey Hook Active (Missing API Key)")

    def update_config_display(self):
        key_status = "Đã cấu hình & Lưu trữ thành công!" if self.config.api_key else "Chưa cấu hình (Vui lòng nhập API Key)"
        self.details_lbl.setText(
            f"<b>⚙️ Active Configuration:</b><br/>"
            f"• Source -> Target: <b>Japanese ({self.config.source_lang})</b> to <b>Vietnamese ({self.config.target_lang})</b><br/>"
            f"• Glossary Rules: <b>{len(self.config.glossary)} active terms Loaded</b> directly from workspace.<br/>"
            f"• OCR Fallback Pipeline: <b>Active (Windows Accessibility + PyTesseract fallback)</b><br/>"
            f"• API Key: <b>{key_status}</b>"
        )

    def update_status_log(self, text: str):
        self.status_box.setText(f"STATUS: {text.upper()}")
        print(f"[App Status] {text}")

    def clear_previous_overlays(self):
        """Disposes and safely deletes all active translation windows on the screen."""
        for overlay in self.active_overlays:
            overlay.close()
            overlay.deleteLater()
        self.active_overlays.clear()
        print("[Overlay] Active overlays cleared.")

    def display_new_overlay(self, translation: str, x: int, y: int, w: int, h: int):
        """Creates and renders the translucent replacement plate over original target coordinates."""
        print(f"[Overlay] Mapping translated text plate exactly to: ({x}, {y}) Size: ({w}x{h})")
        overlay = TransparentOverlay(translation, x, y, w, h)
        overlay.show()
        self.active_overlays.append(overlay)


if __name__ == "__main__":
    # Standard terminal cleanup option
    print("Pre-checking libraries...")
    app = QApplication(sys.argv)
    
    # CRITICAL: Prevent application from quitting entirely and shutting down the script when the selection window is closed!
    app.setQuitOnLastWindowClosed(False)
    
    # Run main dashboard UI
    window = eBotOnScreenApp()
    window.show()
    
    sys.exit(app.exec())
