import sys
import os
import re
import copy
import logging
import sqlite3

from fluent_qss import application_stylesheet

from database import (
    DatabaseManager,
    JOURNAL_EXPORT_ROW_LIMIT,
    NOMENCLATURE_CATEGORIES,
    NOMENCLATURE_CATEGORY_FLIGHT,
    normalize_nomenclature_category,
    SUPPLY_NORMS,
    SUPPLY_NORM_TITLES,
    CLIMATES,
    normalize_supply_norm,
    normalize_climate,
    PROTECTED_UNIT_NAME,
    _export_journal_excel,
    _export_journal_pdf,
    _export_stock_excel,
    _export_stock_pdf,
    _export_person_cards_pdf,
)

from PyQt6.QtCore import Qt, QRectF, QSize, QDate, QTimer, QSettings, QRegularExpression
from PyQt6.QtGui import (
    QCloseEvent,
    QIcon,
    QFontDatabase,
    QFont,
    QColor,
    QPainter,
    QRegularExpressionValidator,
)
from qfluentwidgets import (
    ComboBox,
    FastCalendarPicker,
    FluentIcon,
    FluentWindow,
    LineEdit,
    ListWidget,
    NavigationItemPosition,
    NavigationToolButton,
    PrimaryPushButton,
    PushButton,
    RadioButton,
    SegmentedWidget,
    SpinBox,
    SubtitleLabel,
    TableWidget,
    TitleLabel,
    Theme,
    ToolButton,
    TransparentPushButton,
    TreeWidget,
    setCustomStyleSheet,
    setTheme,
    isDarkTheme,
)

from PyQt6.QtWidgets import (
    QApplication,
    QAbstractItemView,
    QButtonGroup,
    QDialog,
    QFileDialog,
    QFormLayout,
    QFrame,
    QGridLayout,
    QHeaderView,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QListWidgetItem,
    QMenu,
    QMessageBox,
    QSizePolicy,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QToolButton,
    QTreeWidgetItem,
    QVBoxLayout,
    QWidget,
)


DB_NAME = "warehouse.db"
LOG_DIR = "logs"

logger = logging.getLogger("LTO")

_current_theme = "light"

_THEME_COLORS = {
    "light": {
        "success":     "#006644",
        "danger":      "#DE350B",
        "warning":     "#FF8B00",
        "muted":       "#97A0AF",
        "muted_child": "#6B778C",
    },
    "dark": {
        "success":     "#7AB39A",
        "danger":      "#FF6B6B",
        "warning":     "#D4A84B",
        "muted":       "#6B6B6B",
        "muted_child": "#888888",
    },
}


def _theme_color(name: str) -> QColor:
    """Returns a QColor adapted to the current application theme."""
    return QColor(_THEME_COLORS.get(_current_theme, _THEME_COLORS["light"]).get(name, "#000000"))


# Рамка поверх qfluentwidgets: у TableWidget/TreeWidget свой QSS с border:none — глобальный QSS не виден.
_STYLE_FLUENT_TABLE_BORDER_LIGHT = (
    "QTableView[isBorderVisible=true] { border: 1px solid rgba(0, 0, 0, 11); border-radius: 8px; }"
)
_STYLE_FLUENT_TABLE_BORDER_DARK = (
    "QTableView[isBorderVisible=true] { border: 1px solid rgba(255, 255, 255, 26); "
    "border-radius: 8px; }"
)
_STYLE_FLUENT_TREE_BORDER_LIGHT = (
    "QTreeView[isBorderVisible=true] { border: 1px solid rgba(0, 0, 0, 11); border-radius: 8px; }"
)
_STYLE_FLUENT_TREE_BORDER_DARK = (
    "QTreeView[isBorderVisible=true] { border: 1px solid rgba(255, 255, 255, 26); "
    "border-radius: 8px; }"
)
_STYLE_FLUENT_LIST_BORDER_LIGHT = (
    "QListWidget { border: 1px solid rgba(0, 0, 0, 11); border-radius: 8px; }"
)
_STYLE_FLUENT_LIST_BORDER_DARK = (
    "QListWidget { border: 1px solid rgba(255, 255, 255, 26); border-radius: 8px; }"
)


def _style_fluent_table_frame(table: TableWidget) -> None:
    """Включает рамку Fluent-таблицы (setBorderVisible) и слегка подчёркивает её цветом."""
    table.setBorderVisible(True)
    setCustomStyleSheet(table, _STYLE_FLUENT_TABLE_BORDER_LIGHT, _STYLE_FLUENT_TABLE_BORDER_DARK)


def _style_fluent_tree_frame(tree: TreeWidget) -> None:
    """То же для TreeWidget: видимая левая/правая граница поверх встроенного QSS."""
    tree.setBorderVisible(True)
    setCustomStyleSheet(tree, _STYLE_FLUENT_TREE_BORDER_LIGHT, _STYLE_FLUENT_TREE_BORDER_DARK)


def _style_fluent_list_frame(list_widget: ListWidget) -> None:
    """Рамка для ListWidget (в LIST_VIEW.qss border: none)."""
    setCustomStyleSheet(list_widget, _STYLE_FLUENT_LIST_BORDER_LIGHT, _STYLE_FLUENT_LIST_BORDER_DARK)


def _create_fluent_table(
    parent: QWidget | None,
    columns: int,
    *,
    default_row_height: int = 36,
) -> TableWidget:
    """Fluent TableWidget: колонки, скрытый вертикальный заголовок, без переноса текста."""
    w = TableWidget(parent)
    w.setColumnCount(columns)
    w.setRowCount(0)
    w.setWordWrap(False)
    w.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
    w.setAlternatingRowColors(True)
    vh = w.verticalHeader()
    vh.setVisible(False)
    vh.setDefaultSectionSize(default_row_height)
    _style_fluent_table_frame(w)
    return w


def _apply_application_stylesheet(app: QApplication) -> None:
    """Глобальный Fluent-QSS для полей, кнопок и диалогов (см. fluent_qss.py)."""
    app.setStyleSheet(application_stylesheet(_current_theme))


def _setup_logging():
    os.makedirs(LOG_DIR, exist_ok=True)
    log_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), LOG_DIR, "app.log")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[
            logging.FileHandler(log_path, encoding="utf-8"),
            logging.StreamHandler(sys.stderr),
        ],
    )


def _create_journal_calendar_picker(parent: QWidget | None, default_date: QDate) -> FastCalendarPicker:
    """Кнопка с датой и всплывающим Fluent-календарём (FastCalendarPicker / CalendarView)."""
    w = FastCalendarPicker(parent)
    w.setDateFormat("dd.MM.yyyy")
    w.setDate(default_date)
    w.setMinimumWidth(152)
    return w


def _fluent_caption_label(text: str, buddy: QWidget | None = None) -> QLabel:
    """Подпись к полю: цвет из QSS (#FluentCaptionLbl) при смене светлой/тёмной темы."""
    lbl = QLabel(text)
    lbl.setObjectName("FluentCaptionLbl")
    lbl.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
    lbl.setSizePolicy(QSizePolicy.Policy.Minimum, QSizePolicy.Policy.Preferred)
    if buddy is not None:
        lbl.setBuddy(buddy)
    return lbl


class GhostButton(TransparentPushButton):
    """Кнопка без заливки и обводки, только иконка (Fluent TransparentPushButton)."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setText("")


class OpTypeSegmentedWidget(SegmentedWidget):
    """Переключатель ПРИХОД/ВЫДАЧА: одна подложка без нижней полоски Pivot.

    В qfluentwidgets.SegmentedWidget подложка рисуется с y=0, а сегменты могут
    быть смещены по вертикали в QHBoxLayout — текст и «пилюля» расходятся.
    Здесь прямоугольник привязан к geometry() активной кнопки.
    """

    def paintEvent(self, e):
        QWidget.paintEvent(self, e)
        if not self.currentItem():
            return
        painter = QPainter(self)
        painter.setRenderHints(QPainter.RenderHint.Antialiasing)
        if isDarkTheme():
            painter.setPen(QColor(255, 255, 255, 14))
            painter.setBrush(QColor(255, 255, 255, 15))
        else:
            painter.setPen(QColor(0, 0, 0, 19))
            painter.setBrush(QColor(255, 255, 255, 179))
        item = self.currentItem()
        g = item.geometry()
        x = float(self.slideAni.value()) + 1.0
        y = float(g.y() + 1)
        w = max(0.0, float(g.width() - 2))
        h = max(0.0, float(g.height() - 2))
        painter.drawRoundedRect(QRectF(x, y, w, h), 5, 5)


def _make_export_btn(icon: FluentIcon, tooltip: str) -> ToolButton:
    """Кнопка экспорта 32×32: Fluent ToolButton центрирует иконку; PushButton — нет (см. qfluentwidgets)."""
    btn = ToolButton()
    btn.setObjectName("ExportBtn")
    btn._fluent_export_icon = icon  # type: ignore[attr-defined]
    btn.setIcon(icon)
    btn.setIconSize(QSize(18, 18))
    btn.setFixedSize(32, 32)
    btn.setToolTip(tooltip)
    return btn


def _size_display(size_name: str | None) -> str:
    """Для отображения: UNI и пусто → «Без размера»."""
    if not size_name or size_name.strip().upper() == "UNI":
        return "Без размера"
    return size_name


def _is_no_size(size_name: str | None) -> bool:
    """Вариант без размера (UNI или «Без размера»)."""
    return (size_name or "").strip().upper() in ("UNI", "БЕЗ РАЗМЕРА")


def _format_db_date_iso_to_display(iso: str | None) -> str:
    """Дата журнала TEXT (yyyy-MM-dd) → dd.MM.yyyy для отображения."""
    if not iso:
        return ""
    s = str(iso).strip()[:10]
    d = QDate.fromString(s, Qt.DateFormat.ISODate)
    return d.toString("dd.MM.yyyy") if d.isValid() else s


def _format_work_order_doc_period(first_iso: str | None, last_iso: str | None) -> str:
    """Период выдачи по одному номеру документа (одна дата или «с — по»)."""
    a = _format_db_date_iso_to_display(first_iso)
    b = _format_db_date_iso_to_display(last_iso)
    if not a:
        return b
    if not b or a == b:
        return a
    return f"{a} — {b}"


def _basket_total_units(basket: list[dict]) -> int:
    """Суммарное число единиц имущества: сумма qty (мат. средства) + 1 на каждую серийную позицию."""
    total = 0
    for p in basket:
        if p.get("item_type") == "serial":
            total += 1
        else:
            total += int(p.get("qty") or 0)
    return total


def _journal_row_value(row: object, key: str, default=None):
    """Значение поля строки журнала (sqlite3.Row не поддерживает .get())."""
    try:
        return row[key]
    except (KeyError, TypeError, IndexError):
        return default


def _journal_operation_total_units(rows: list) -> int:
    """Единицы по строкам операции из журнала: quantity для мат. средств, 1 ед. на каждую серийную строку."""
    total = 0
    for r in rows:
        if (_journal_row_value(r, "item_type") or "") == "serial":
            total += 1
        else:
            q = _journal_row_value(r, "quantity", 0)
            try:
                total += int(q or 0)
            except (TypeError, ValueError):
                pass
    return total


def _split_serial_numbers_from_input(text: str) -> list[str]:
    """Список S/N из строки ввода при приходе: через запятую, пустые части отбрасываются."""
    return [p.strip() for p in text.split(",") if p.strip()]


def _optional_manufacture_year_from_line_edit(edit: LineEdit) -> tuple[int | None, str | None]:
    """Год из поля до 4 цифр: пусто → (None, None); иначе ровно 4 цифры и диапазон 1900–2100."""
    s = edit.text().strip()
    if not s:
        return None, None
    if len(s) != 4:
        return (
            None,
            "Год выпуска: введите 4 цифры (например, 2024) или оставьте поле пустым.",
        )
    y = int(s)
    if not (1900 <= y <= 2100):
        return None, "Год выпуска: допустимы значения от 1900 до 2100."
    return y, None


def _configure_manufacture_year_line_edit(edit: LineEdit) -> None:
    """Поле года: только цифры, не более 4 символов."""
    edit.setMaxLength(4)
    edit.setPlaceholderText("ГГГГ")
    edit.setValidator(
        QRegularExpressionValidator(QRegularExpression(r"^\d*$"))
    )


_STOCK_SERIAL_TREE_ROLE_KIND = "stock_serial"


def _safe_sort_table_widget(table: QTableWidget, column: int, order: Qt.SortOrder) -> None:
    """Программная сортировка с блокировкой сигналов заголовка (избегает вылетов при частых кликах)."""
    if table.rowCount() <= 0:
        return
    cc = table.columnCount()
    if column < 0 or column >= cc:
        return
    hh = table.horizontalHeader()
    prev_block = hh.signalsBlocked()
    hh.blockSignals(True)
    try:
        hh.setSortIndicator(column, order)
        table.sortByColumn(column, order)
    finally:
        if not prev_block:
            hh.blockSignals(False)


def _safe_sort_tree_widget(tree: TreeWidget, column: int, order: Qt.SortOrder) -> None:
    """То же для дерева склада / номенклатуры (QTreeWidget)."""
    if tree.topLevelItemCount() <= 0:
        return
    cc = tree.columnCount()
    if column < 0 or column >= cc:
        return
    header = tree.header()
    prev_block = header.signalsBlocked()
    header.blockSignals(True)
    try:
        header.setSortIndicator(column, order)
        tree.sortByColumn(column, order)
    finally:
        if not prev_block:
            header.blockSignals(False)


class NewItemDialog(QDialog):
    def __init__(
        self,
        db: "DatabaseManager",
        parent=None,
        edit_item_id: int | None = None,
        default_category: str | None = None,
    ):
        super().__init__(parent)
        self.db = db
        self.edit_item_id = edit_item_id
        self.setWindowTitle("Редактировать изделие" if edit_item_id else "Создать изделие")
        self._build_ui()
        if edit_item_id:
            row = self.db.get_item(edit_item_id)
            if row:
                self.name_edit.setText(row["name"] or "")
                self.base_code_edit.setText(row["base_code"] or "")
                self.uom_edit.setText(row["uom"] or "шт")
                self.qty_radio.setChecked(row["type"] == "qty")
                self.serial_radio.setChecked(row["type"] == "serial")
                try:
                    cval = row["category"]
                except (KeyError, IndexError, TypeError):
                    cval = None
                cat = normalize_nomenclature_category(cval)
                idx = self.category_combo.findText(cat)
                self.category_combo.setCurrentIndex(idx if idx >= 0 else 0)
        else:
            dc = normalize_nomenclature_category(default_category)
            idx = self.category_combo.findText(dc)
            self.category_combo.setCurrentIndex(idx if idx >= 0 else 0)

    def _build_ui(self):
        layout = QVBoxLayout(self)

        form = QFormLayout()
        self.name_edit = LineEdit()

        self.base_code_edit = LineEdit()
        self.base_code_edit.setMaxLength(10)
        self.base_code_edit.setPlaceholderText("10 цифр, например 1776184605")
        self.base_code_edit.setInputMask("9999999999")

        self.uom_edit = LineEdit()
        self.uom_edit.setText("шт")

        form.addRow(_fluent_caption_label("Название:", self.name_edit), self.name_edit)
        form.addRow(_fluent_caption_label("Н/Н (базовый):", self.base_code_edit), self.base_code_edit)
        form.addRow(_fluent_caption_label("Ед. изм.:", self.uom_edit), self.uom_edit)

        self.category_combo = ComboBox()
        for c in NOMENCLATURE_CATEGORIES:
            self.category_combo.addItem(c)
        form.addRow(
            _fluent_caption_label("Категория:", self.category_combo),
            self.category_combo,
        )

        type_layout = QHBoxLayout()
        self.qty_radio = RadioButton("Мат. средства")
        self.serial_radio = RadioButton("Основные средства")
        self.qty_radio.setChecked(True)
        type_layout.addWidget(self.qty_radio)
        type_layout.addWidget(self.serial_radio)

        type_group = QButtonGroup(self)
        type_group.addButton(self.qty_radio)
        type_group.addButton(self.serial_radio)

        type_wrapper = QWidget()
        type_wrapper.setLayout(type_layout)
        form.addRow(_fluent_caption_label("Тип учета:", type_wrapper), type_wrapper)

        layout.addLayout(form)

        btn_layout = QHBoxLayout()
        btn_layout.addStretch()
        self.cancel_btn = PushButton("Отмена")
        self.ok_btn = PrimaryPushButton("Сохранить")
        self.ok_btn.setDefault(True)
        btn_layout.addWidget(self.cancel_btn)
        btn_layout.addWidget(self.ok_btn)
        layout.addLayout(btn_layout)

        self.ok_btn.clicked.connect(self.accept)
        self.cancel_btn.clicked.connect(self.reject)

    def get_data(self):
        name = self.name_edit.text().strip()
        base_code = self.base_code_edit.text().strip()
        uom = self.uom_edit.text().strip()
        item_type = "qty" if self.qty_radio.isChecked() else "serial"
        category = normalize_nomenclature_category(self.category_combo.currentText())
        return name, base_code, uom, item_type, category

    def accept(self):
        name, base_code, uom, _, __ = self.get_data()
        if not name or not uom:
            QMessageBox.warning(self, "Ошибка", "Заполните все поля.")
            return
        if not base_code.isdigit() or len(base_code) != 10:
            QMessageBox.warning(self, "Ошибка", "Н/Н (базовый) должен содержать ровно 10 цифр.")
            return
        super().accept()


class NewVariantDialog(QDialog):
    def __init__(self, base_code: str, parent=None, db: "DatabaseManager | None" = None, edit_variant_id: int | None = None):
        super().__init__(parent)
        self.setWindowTitle("Редактировать размер" if edit_variant_id else "Добавить размер")
        self.base_code = base_code
        self.edit_variant_id = edit_variant_id
        self._db = db
        self._build_ui()
        if edit_variant_id and db:
            row = db.get_variant_with_item(edit_variant_id)
            if row:
                self.size_edit.setText(row["size_name"] or "")
                self.full_code_edit.setText(row["full_code"] or "")

    def _build_ui(self):
        layout = QVBoxLayout(self)
        form = QFormLayout()

        self.size_edit = LineEdit()
        self.size_edit.setPlaceholderText("например: 44-170 или Без размера")

        self.full_code_edit = LineEdit()
        self.full_code_edit.setMaxLength(10)
        self.full_code_edit.setPlaceholderText("10 цифр, например 1776184606")
        self.full_code_edit.setInputMask("9999999999")

        form.addRow(_fluent_caption_label("Размер:", self.size_edit), self.size_edit)
        form.addRow(_fluent_caption_label("Н/Н (полный):", self.full_code_edit), self.full_code_edit)

        hint = QLabel(f"Базовый Н/Н изделия: <b>{self.base_code}</b>")
        hint.setObjectName("VariantHint")
        form.addRow("", hint)

        layout.addLayout(form)

        btn_layout = QHBoxLayout()
        btn_layout.addStretch()
        self.cancel_btn = PushButton("Отмена")
        self.ok_btn = PrimaryPushButton("Сохранить")
        self.ok_btn.setDefault(True)
        btn_layout.addWidget(self.cancel_btn)
        btn_layout.addWidget(self.ok_btn)
        layout.addLayout(btn_layout)

        self.ok_btn.clicked.connect(self.accept)
        self.cancel_btn.clicked.connect(self.reject)

    def get_data(self):
        size = self.size_edit.text().strip()
        full_code = self.full_code_edit.text().strip()
        return size, full_code

    def accept(self):
        size, full_code = self.get_data()
        if not size:
            QMessageBox.warning(self, "Ошибка", "Укажите размер.")
            return
        if not full_code.isdigit() or len(full_code) != 10:
            QMessageBox.warning(self, "Ошибка", "Н/Н (полный) должен содержать ровно 10 цифр.")
            return
        super().accept()


class NomenclatureTab(QWidget):
    def __init__(self, db: DatabaseManager, parent=None):
        super().__init__(parent)
        self.db = db
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(200)
        self._search_timer.timeout.connect(self._apply_nom_filter)
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        top_row = QHBoxLayout()
        top_row.setSpacing(8)
        self.category_combo = ComboBox()
        self.category_combo.setMinimumWidth(220)
        for c in NOMENCLATURE_CATEGORIES:
            self.category_combo.addItem(c)
        saved_cat = QSettings("LTO2", "App").value(
            NOMENCLATURE_CATEGORY_SETTINGS_KEY,
            NOMENCLATURE_CATEGORY_FLIGHT,
            type=str,
        )
        self.category_combo.blockSignals(True)
        idx = self.category_combo.findText(saved_cat)
        self.category_combo.setCurrentIndex(idx if idx >= 0 else 0)
        self.category_combo.blockSignals(False)
        top_row.addWidget(_fluent_caption_label("Категория:", self.category_combo))
        top_row.addWidget(self.category_combo)
        top_row.addSpacing(16)

        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("По наименованию и номенклатурному номеру…")
        top_row.addWidget(_fluent_caption_label("Поиск:", self.search_edit))
        top_row.addWidget(self.search_edit, 1)
        layout.addLayout(top_row)
        self.category_combo.currentIndexChanged.connect(self._on_nom_category_changed)

        self.tree = TreeWidget()
        self.tree.setColumnCount(4)
        self.tree.setHeaderLabels(["Н/Н (базовый)", "Название", "Размер", "Ед. изм."])
        header = self.tree.header()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        header.setStretchLastSection(False)
        self.tree.setColumnWidth(0, 150)
        self.tree.setColumnWidth(2, 120)
        self.tree.setColumnWidth(3, 80)
        self.tree.setRootIsDecorated(False)
        self.tree.setIndentation(16)
        self.tree.setUniformRowHeights(True)
        self.tree.setExpandsOnDoubleClick(True)
        self.tree.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.tree.setSortingEnabled(True)
        self.tree.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.tree.customContextMenuRequested.connect(self._on_nom_context_menu)
        self.tree.itemClicked.connect(self._on_nom_item_clicked)
        self.search_edit.textChanged.connect(lambda _: self._search_timer.start())
        _style_fluent_tree_frame(self.tree)
        layout.addWidget(self.tree)

        btn_row = QHBoxLayout()
        self.new_item_btn = PushButton("Создать изделие")
        self.edit_item_btn = PushButton("Редактировать")
        self.delete_item_btn = PushButton("Удалить")
        self.delete_item_btn.setObjectName("DangerBtn")
        self.import_excel_btn = _make_export_btn(FluentIcon.FOLDER, "Загрузить из Excel")
        btn_row.addWidget(self.new_item_btn)
        btn_row.addWidget(self.edit_item_btn)
        btn_row.addWidget(self.delete_item_btn)
        btn_row.addWidget(self.import_excel_btn)
        btn_row.addStretch()
        layout.addLayout(btn_row)

        self.new_item_btn.clicked.connect(self.on_new_item)
        self.edit_item_btn.clicked.connect(self.on_edit_item)
        self.delete_item_btn.clicked.connect(self.on_delete_item)
        self.import_excel_btn.clicked.connect(self.on_import_from_excel)

    def _on_nom_category_changed(self, _index: int) -> None:
        QSettings("LTO2", "App").setValue(
            NOMENCLATURE_CATEGORY_SETTINGS_KEY,
            self.category_combo.currentText(),
        )
        self.reload()

    def _selected_item_id(self) -> int | None:
        """Id изделия: для строки изделия или для выбранного дочернего размера (через родителя)."""
        current = self.tree.currentItem()
        if not current:
            return None
        parent = current.parent()
        if parent is not None:
            raw = parent.data(0, Qt.ItemDataRole.UserRole)
            return int(raw) if raw is not None else None
        raw = current.data(0, Qt.ItemDataRole.UserRole)
        return int(raw) if raw is not None else None

    def _selected_variant_id(self) -> int | None:
        """Id варианта (размера), если выбрана дочерняя строка дерева."""
        current = self.tree.currentItem()
        if not current or current.parent() is None:
            return None
        raw = current.data(0, Qt.ItemDataRole.UserRole)
        try:
            return int(raw) if raw is not None else None
        except (TypeError, ValueError):
            return None

    def _on_nom_item_clicked(self, item: QTreeWidgetItem, column: int):
        if item.childCount() > 0:
            item.setExpanded(not item.isExpanded())

    def _on_nom_context_menu(self, pos):
        item = self.tree.itemAt(pos)
        if not item:
            return
        gpos = self.tree.viewport().mapToGlobal(pos)
        parent = item.parent()
        if parent is None:
            item_id = item.data(0, Qt.ItemDataRole.UserRole)
            if item_id is None:
                return
            menu = QMenu(self)
            add_size_action = menu.addAction("Добавить размер")
            action = menu.exec(gpos)
            if action == add_size_action:
                self._add_variant_for_item(int(item_id))
            return
        variant_id = item.data(0, Qt.ItemDataRole.UserRole)
        if variant_id is None:
            return
        menu = QMenu(self)
        menu.addAction("Редактировать размер").setData("edit")
        menu.addAction("Удалить размер").setData("delete")
        act = menu.exec(gpos)
        if act is None:
            return
        vid = int(variant_id)
        if act.data() == "edit":
            self._edit_variant_by_id(vid)
        elif act.data() == "delete":
            self._delete_variant_by_id(vid)

    def _add_variant_for_item(self, item_id: int):
        item_row = self.db.get_item(item_id)
        if not item_row:
            return
        base_code = item_row["base_code"]
        item_type = item_row["type"]
        dlg = NewVariantDialog(base_code, self, db=self.db)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            size_name, full_code = dlg.get_data()
            try:
                self.db.add_variant(item_id, size_name, full_code, item_type)
            except sqlite3.IntegrityError as e:
                logger.warning("Add variant duplicate: %s", e)
                QMessageBox.warning(
                    self,
                    "Ошибка",
                    "Вариант с таким полным кодом уже существует.",
                )
                return
            self.reload()

    def _edit_variant_by_id(self, variant_id: int) -> None:
        meta = self.db.get_variant_with_item(variant_id)
        if not meta:
            return
        base_code = meta["base_code"] or ""
        dlg = NewVariantDialog(base_code, self, db=self.db, edit_variant_id=variant_id)
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return
        size_name, full_code = dlg.get_data()
        try:
            self.db.update_variant(variant_id, size_name, full_code)
        except sqlite3.IntegrityError as e:
            logger.warning("Update variant failed: %s", e)
            QMessageBox.warning(
                self,
                "Ошибка",
                "Не удалось сохранить: полный Н/Н уже используется другим вариантом.",
            )
            return
        except Exception as e:
            logger.exception("Update variant failed: %s", e)
            QMessageBox.critical(self, "Ошибка", f"Не удалось сохранить размер:\n{e}")
            return
        self.reload()

    def _delete_variant_by_id(self, variant_id: int) -> None:
        meta = self.db.get_variant_with_item(variant_id)
        if not meta:
            return
        item_name = meta["item_name"] or ""
        size_disp = _size_display(meta["size_name"])
        full_code = meta["full_code"] or ""
        has_j = self.db.has_journal_entries_for_variant(variant_id)
        wo_n = self.db.work_order_items_count_for_variant(variant_id)
        if meta["item_type"] == "qty":
            stock = self.db.get_qty_stock(variant_id)
        else:
            stock = len(self.db.get_serials_for_variant(variant_id))
        warn_lines: list[str] = []
        if has_j:
            warn_lines.append("Записи журнала по этому размеру будут удалены.")
        if wo_n:
            warn_lines.append(f"Строки в нарядах ({wo_n}) с этой позицией будут удалены.")
        if stock > 0:
            warn_lines.append(f"Остаток на складе ({stock} ед.) будет потерян.")
        extra = "\n\n" + "\n".join(warn_lines) if warn_lines else ""
        msg = (
            f"Удалить размер «{size_disp}» (полный Н/Н {full_code}) изделия «{item_name}»?{extra}\n\n"
            "Продолжить?"
        )
        reply = QMessageBox.question(
            self,
            "Удаление размера",
            msg,
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.delete_variant(variant_id)
        except Exception as e:
            logger.exception("Delete variant failed: %s", e)
            QMessageBox.critical(self, "Ошибка", f"Не удалось удалить размер:\n{e}")
            return
        self.reload()

    def reload(self):
        self.tree.clear()
        cat = normalize_nomenclature_category(self.category_combo.currentText())
        for row in self.db.get_nomenclature_tree_data(category=cat):
            top = _CodeSortTreeItem(self.tree)
            top.setText(0, row["base_code"])
            top.setText(1, row["name"])
            top.setText(2, "")
            top.setText(3, row["uom"] or "шт")
            top.setData(0, Qt.ItemDataRole.UserRole, row["id"])
            top.setFlags(top.flags() & ~Qt.ItemFlag.ItemIsEditable)
            variants = row["variants"]
            # Не показываем в дочерних строках вариант «Без размера» — он дублирует материнскую строку (базовый н/н)
            size_variants = [
                v for v in variants
                if (v["size_name"] or "").strip().lower() != "без размера"
            ]
            if not size_variants:
                top.setChildIndicatorPolicy(QTreeWidgetItem.ChildIndicatorPolicy.DontShowIndicator)
            else:
                for v in size_variants:
                    child = _CodeSortTreeItem(top)
                    child.setText(0, v["full_code"])
                    child.setText(1, "")
                    child.setText(2, _size_display(v["size_name"]))
                    child.setText(3, row["uom"] or "шт")
                    child.setFlags(child.flags() & ~Qt.ItemFlag.ItemIsEditable)
                    child.setData(0, Qt.ItemDataRole.UserRole, v["id"])
                top.setExpanded(False)
        self._apply_nom_filter()

    def _apply_nom_filter(self):
        """Показать/скрыть строки дерева по поиску (наименование, базовый и полный н/н)."""
        text = self.search_edit.text().strip().lower()
        root = self.tree.invisibleRootItem()
        for i in range(root.childCount()):
            top = root.child(i)
            visible = self._nom_item_matches(top, text)
            top.setHidden(not visible)

    def _nom_item_matches(self, item: QTreeWidgetItem, text: str) -> bool:
        """True, если узел или его дети содержат текст в наименовании или н/н."""
        if not text:
            return True
        for c in range(item.columnCount()):
            if text in (item.text(c) or "").lower():
                return True
        for i in range(item.childCount()):
            child = item.child(i)
            for c in range(child.columnCount()):
                if text in (child.text(c) or "").lower():
                    return True
        return False

    def on_new_item(self):
        dlg = NewItemDialog(
            self.db,
            self,
            default_category=self.category_combo.currentText(),
        )
        if dlg.exec() == QDialog.DialogCode.Accepted:
            name, base_code, uom, item_type, category = dlg.get_data()
            try:
                new_id = self.db.add_item(name, base_code, uom, item_type, category=category)
                self.db.add_variant(new_id, "Без размера", base_code, item_type)
            except sqlite3.IntegrityError as e:
                logger.warning("Add item failed: %s", e)
                QMessageBox.warning(self, "Ошибка", f"Не удалось создать изделие:\n{e}")
                return
            self.reload()

    def on_edit_item(self):
        vid = self._selected_variant_id()
        if vid is not None:
            self._edit_variant_by_id(vid)
            return
        item_id = self._selected_item_id()
        if item_id is None:
            QMessageBox.warning(self, "Ошибка", "Выберите изделие или размер для редактирования.")
            return
        dlg = NewItemDialog(self.db, self, edit_item_id=item_id)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            name, base_code, uom, item_type, category = dlg.get_data()
            try:
                self.db.update_item(
                    item_id, name, base_code, uom, item_type, category=category
                )
            except sqlite3.IntegrityError as e:
                logger.warning("Update item failed: %s", e)
                QMessageBox.warning(self, "Ошибка", "Не удалось сохранить изделие (возможно, дубликат Н/Н).")
                return
            self.reload()

    def on_delete_item(self):
        vid = self._selected_variant_id()
        if vid is not None:
            self._delete_variant_by_id(vid)
            return
        item_id = self._selected_item_id()
        if item_id is None:
            QMessageBox.warning(self, "Удаление", "Выберите изделие или размер для удаления.")
            return
        item_row = self.db.get_item(item_id)
        if not item_row:
            return
        item_name = item_row["name"]
        has_history = self.db.has_journal_entries_for_item(item_id)
        if has_history:
            msg = (
                f"Изделие «{item_name}» имеет историю операций.\n"
                "Удаление удалит все варианты, остатки и записи журнала.\n\n"
                "Вы уверены?"
            )
        else:
            msg = f"Удалить изделие «{item_name}» и все его варианты?"
        reply = QMessageBox.question(
            self, "Подтверждение удаления", msg,
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.delete_item(item_id)
            logger.info("Item deleted: id=%s name=%s", item_id, item_name)
        except Exception as e:
            logger.exception("Delete item failed: %s", e)
            QMessageBox.critical(self, "Ошибка", f"Не удалось удалить изделие:\n{e}")
            return
        self.reload()

    def on_import_from_excel(self):
        path, _ = QFileDialog.getOpenFileName(
            self,
            "Загрузить номенклатуру из Excel",
            "",
            "Excel (*.xlsx);;Все файлы (*)",
        )
        if not path:
            return
        items_added, variants_added, errors = self.db.import_nomenclature_from_excel(
            path,
            category=self.category_combo.currentText(),
        )
        if items_added == 0 and variants_added == 0 and not errors:
            QMessageBox.information(self, "Импорт", "В файле нет данных для импорта.")
            return
        if errors and (items_added == 0 and variants_added == 0):
            QMessageBox.warning(
                self,
                "Ошибка импорта",
                "Импорт не выполнен.\n\n" + "\n".join(errors[:15]) + ("\n…" if len(errors) > 15 else ""),
            )
            return
        self.reload()
        msg = f"Импортировано: {items_added} изделий, {variants_added} вариантов."
        if errors:
            msg += "\n\nПредупреждения:\n" + "\n".join(errors[:10]) + ("\n…" if len(errors) > 10 else "")
        QMessageBox.information(self, "Импорт из Excel", msg)


class OperationDetailDialog(QDialog):
    """Модальное окно с деталями одной операции."""

    def __init__(self, op_data: dict, db: DatabaseManager, parent=None):
        super().__init__(parent)
        self._op_data = op_data
        self.db = db
        self.was_reversed = False
        self.setObjectName("OperationDetailDialog")
        op_type = "ПРИХОД" if op_data["op_type"] == "IN" else "ВЫДАЧА"
        _doc = (op_data.get("doc_name") or "").strip()
        _wo = (op_data.get("work_order_no") or "").strip()
        if _doc and _wo:
            self.setWindowTitle(f"Документ № {_doc} · наряд {_wo}")
        elif _doc:
            self.setWindowTitle(f"Документ № {_doc}")
        elif _wo:
            self.setWindowTitle(f"Наряд {_wo}")
        else:
            self.setWindowTitle("Операция")
        self.setMinimumWidth(720)
        self.setMinimumHeight(400)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(16)

        # Шапка документа
        header_frame = QFrame()
        header_frame.setObjectName("OpDetailHeader")
        hf_layout = QGridLayout(header_frame)
        hf_layout.setContentsMargins(16, 12, 16, 12)
        hf_layout.setHorizontalSpacing(32)
        hf_layout.setVerticalSpacing(6)

        def _lbl_key(text):
            l = QLabel(text)
            l.setObjectName("OpDetailKey")
            return l

        def _lbl_val(text):
            l = QLabel(text)
            l.setObjectName("OpDetailVal")
            return l

        hf_layout.addWidget(_lbl_key("ДОКУМЕНТ"), 0, 0)
        hf_layout.addWidget(_lbl_val(_doc or "—"), 1, 0)
        hf_layout.addWidget(_lbl_key("НАРЯД"), 0, 1)
        hf_layout.addWidget(_lbl_val(_wo or "—"), 1, 1)
        hf_layout.addWidget(_lbl_key("ОПЕРАЦИЯ"), 0, 2)
        hf_layout.addWidget(_lbl_val(op_type), 1, 2)
        hf_layout.addWidget(_lbl_key("ДАТА"), 0, 3)
        hf_layout.addWidget(_lbl_val(op_data["date"]), 1, 3)
        hf_layout.addWidget(_lbl_key("ПОДРАЗДЕЛЕНИЕ"), 0, 4)
        hf_layout.addWidget(_lbl_val(op_data["unit_name"] or "—"), 1, 4)
        layout.addWidget(header_frame)

        n_pos = len(op_data["rows"])
        n_units = _journal_operation_total_units(op_data["rows"])
        pos_label = QLabel(f"Позиции: {n_pos} · всего {n_units} ед.")
        pos_label.setObjectName("OpDetailPosLabel")
        layout.addWidget(pos_label)

        table = _create_fluent_table(self, 5)
        table.setHorizontalHeaderLabels(
            ["Название", "Размер", "Н/Н (полный)", "Кол-во / S/N", "Год выпуска"]
        )
        hh = table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.Fixed)
        hh.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        table.setColumnWidth(1, 120)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)

        for r in op_data["rows"]:
            row_idx = table.rowCount()
            table.insertRow(row_idx)
            qty_sn = r["factory_sn"] if r["factory_sn"] else str(r["quantity"] or "")
            my = r["manufacture_year"]
            my_txt = str(int(my)) if my is not None else "—"
            table.setItem(row_idx, 0, QTableWidgetItem(r["item_name"]))
            table.setItem(row_idx, 1, QTableWidgetItem(_size_display(r["size_name"])))
            table.setItem(row_idx, 2, QTableWidgetItem(r["full_code"] or ""))
            table.setItem(row_idx, 3, QTableWidgetItem(qty_sn))
            table.setItem(row_idx, 4, QTableWidgetItem(my_txt if r["factory_sn"] else "—"))

        layout.addWidget(table, 1)

        btn_row = QHBoxLayout()
        reverse_btn = PushButton("Отменить операцию")
        reverse_btn.setObjectName("DangerBtn")
        reverse_btn.clicked.connect(self._on_reverse)
        btn_row.addWidget(reverse_btn)
        btn_row.addStretch()
        close_btn = PushButton("Закрыть")
        close_btn.setFixedWidth(120)
        close_btn.clicked.connect(self.accept)
        btn_row.addWidget(close_btn)
        layout.addLayout(btn_row)

    def _on_reverse(self):
        op = self._op_data
        n = len(op["rows"])
        u = _journal_operation_total_units(op["rows"])
        op_label = "ПРИХОД" if op["op_type"] == "IN" else "ВЫДАЧА"
        wo = (op.get("work_order_no") or "").strip()
        wo_part = f", наряд «{wo}»" if wo else ""
        reply = QMessageBox.warning(
            self,
            "Отмена операции",
            f"Отменить операцию {op_label} (документ «{op['doc_name'] or '—'}»{wo_part}, "
            f"{u} ед., {n} поз.)?\n\n"
            "Все позиции будут возвращены на склад (или списаны, если это был приход). "
            "Действие необратимо.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.reverse_operation(op["rows"])
        except Exception as e:
            logger.exception("Reverse operation failed: %s", e)
            QMessageBox.critical(self, "Ошибка", f"Не удалось отменить операцию:\n{e}")
            return
        self.was_reversed = True
        QMessageBox.information(self, "Успех", f"Операция отменена: {u} ед. ({n} поз.).")
        self.accept()


def _natural_sort_key(text: str) -> tuple:
    """Ключ «естественной» сортировки: цифровые фрагменты сравниваются как числа
    (1776184602 < 1776184610), текстовые — без учёта регистра."""
    key: list[tuple] = []
    for part in re.split(r"(\d+)", text or ""):
        if part.isdigit():
            key.append((0, int(part), ""))
        else:
            key.append((1, 0, part.casefold()))
    return tuple(key)


class _CodeSortTreeItem(QTreeWidgetItem):
    """Узел дерева: сортировка по текущей колонке с числовым порядком в н/н."""

    def __lt__(self, other: QTreeWidgetItem) -> bool:
        tree = self.treeWidget()
        col = tree.sortColumn() if tree is not None else 0
        return _natural_sort_key(self.text(col)) < _natural_sort_key(other.text(col))


class _CodeSortTableItem(QTableWidgetItem):
    """Ячейка таблицы: сортировка по н/н как по числам, а не по тексту."""

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, QTableWidgetItem):
            return NotImplemented
        return _natural_sort_key(self.text()) < _natural_sort_key(other.text())


class _IntSortTableItem(QTableWidgetItem):
    """Ячейка таблицы: сортировка по целому числу из текста (колонка «Позиций»)."""

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, QTableWidgetItem):
            return NotImplemented
        try:
            return int(self.text()) < int(other.text())
        except ValueError:
            return self.text().casefold() < other.text().casefold()


def _journal_row_item(text: str, op_idx: int) -> QTableWidgetItem:
    """Ячейка журнала: UserRole = индекс в JournalTab._ops (стабилен при перестановке строк)."""
    it = QTableWidgetItem(text)
    it.setData(Qt.ItemDataRole.UserRole, op_idx)
    return it


class JournalTab(QWidget):
    """Вкладка журнала операций: плоский список, двойной клик открывает документ."""

    def __init__(self, db: DatabaseManager, on_data_changed=None, parent=None):
        super().__init__(parent)
        self.db = db
        self._on_data_changed = on_data_changed
        self._ops: list[dict] = []
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(200)
        self._search_timer.timeout.connect(self._apply_journal_filter)
        self._build_ui()
        self.load_units()
        self.load_journal()

    def _build_ui(self):
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(24, 20, 24, 20)
        main_layout.setSpacing(12)

        hint = QLabel("Двойной клик по строке — открыть документ операции")
        hint.setObjectName("JournalHint")
        main_layout.addWidget(hint)

        filter_layout = QHBoxLayout()
        filter_layout.setSpacing(12)
        filter_layout.setContentsMargins(0, 0, 0, 0)

        self.date_from_edit = _create_journal_calendar_picker(
            self, QDate.currentDate().addMonths(-1)
        )
        self.date_to_edit = _create_journal_calendar_picker(self, QDate.currentDate())
        self.filter_unit_combo = ComboBox()
        self.filter_unit_combo.setMinimumWidth(160)

        from_block = QWidget()
        from_lay = QHBoxLayout(from_block)
        from_lay.setContentsMargins(0, 0, 0, 0)
        from_lay.setSpacing(6)
        from_lay.addWidget(_fluent_caption_label("Дата с:"))
        from_lay.addWidget(self.date_from_edit)
        from_block.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)

        to_block = QWidget()
        to_lay = QHBoxLayout(to_block)
        to_lay.setContentsMargins(0, 0, 0, 0)
        to_lay.setSpacing(6)
        to_lay.addWidget(_fluent_caption_label("по:"))
        to_lay.addWidget(self.date_to_edit)
        to_block.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)

        unit_block = QWidget()
        unit_lay = QHBoxLayout(unit_block)
        unit_lay.setContentsMargins(0, 0, 0, 0)
        unit_lay.setSpacing(8)
        unit_lay.addWidget(_fluent_caption_label("Подразделение:"))
        unit_lay.addWidget(self.filter_unit_combo, 1)
        unit_block.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)

        self.filter_btn = PushButton("Применить")
        _fa = Qt.AlignmentFlag.AlignVCenter
        filter_layout.addWidget(from_block, 0, _fa)
        filter_layout.addWidget(to_block, 0, _fa)
        filter_layout.addWidget(unit_block, 1, _fa)
        filter_layout.addWidget(self.filter_btn, 0, _fa)
        filter_layout.addStretch(1)
        self.export_journal_excel_btn = _make_export_btn(FluentIcon.SAVE_AS, "Экспорт в Excel")
        self.export_journal_pdf_btn = _make_export_btn(FluentIcon.PRINT, "Экспорт в PDF")
        filter_layout.addWidget(self.export_journal_excel_btn, 0, _fa)
        filter_layout.addWidget(self.export_journal_pdf_btn, 0, _fa)
        main_layout.addLayout(filter_layout)

        # Строка поиска
        search_layout = QHBoxLayout()
        search_layout.setSpacing(8)
        search_layout.addWidget(_fluent_caption_label("Поиск:"))
        self.journal_search_edit = LineEdit()
        self.journal_search_edit.setPlaceholderText(
            "Документ, наряд, дата, число единиц или наименование имущества\u2026"
        )
        self.journal_search_edit.textChanged.connect(lambda _: self._search_timer.start())
        search_layout.addWidget(self.journal_search_edit)
        main_layout.addLayout(search_layout)

        # Плоская таблица — одна строка на операцию
        self.journal_table = _create_fluent_table(self, 7)
        self.journal_table.setHorizontalHeaderLabels(
            [
                "Дата",
                "Операция",
                "Документ",
                "Наряд",
                "Позиций",
                "Кол-во ед.",
                "Подразделение",
            ]
        )
        hh = self.journal_table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        hh.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(5, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(6, QHeaderView.ResizeMode.ResizeToContents)
        self.journal_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.journal_table.setSortingEnabled(True)
        self.journal_table.cellDoubleClicked.connect(self._on_row_double_click)
        main_layout.addWidget(self.journal_table, 1)

        self.filter_btn.clicked.connect(self.load_journal)
        self.export_journal_excel_btn.clicked.connect(self.on_export_journal_excel)
        self.export_journal_pdf_btn.clicked.connect(self.on_export_journal_pdf)

    def load_units(self):
        units = self.db.get_units()
        self.filter_unit_combo.clear()
        self.filter_unit_combo.addItem("— Все —", None, None)
        for u in units:
            self.filter_unit_combo.addItem(u["name"], None, u["id"])

    def _on_row_double_click(self, row: int, _col: int):
        it = self.journal_table.item(row, 0)
        if not it:
            return
        raw = it.data(Qt.ItemDataRole.UserRole)
        if raw is None:
            return
        try:
            op_idx = int(raw)
        except (TypeError, ValueError):
            return
        if not (0 <= op_idx < len(self._ops)):
            return
        dlg = OperationDetailDialog(self._ops[op_idx], self.db, self)
        dlg.exec()
        if dlg.was_reversed:
            self.load_journal()
            if self._on_data_changed:
                self._on_data_changed()

    def load_journal(self):
        date_from = self.date_from_edit.getDate().toString("yyyy-MM-dd")
        date_to   = self.date_to_edit.getDate().toString("yyyy-MM-dd")
        unit_id   = self.filter_unit_combo.currentData()
        rows = self.db.get_journal_view(date_from=date_from, date_to=date_to, unit_id=unit_id)

        groups: dict = {}
        for row in rows:
            date_only = (row["date"] or "")[:10]
            key = (row["doc_name"] or "", date_only, row["op_type"], row["unit_name"] or "")
            if key not in groups:
                groups[key] = {
                    "doc_name":  row["doc_name"] or "",
                    "date":      date_only,
                    "op_type":   row["op_type"],
                    "unit_name": row["unit_name"] or "",
                    "rows":      [],
                    "work_order_no": None,
                }
            wn = (row["work_order_no"] or "").strip()
            if wn:
                cur_wo = groups[key]["work_order_no"]
                if cur_wo is None:
                    groups[key]["work_order_no"] = wn
                elif cur_wo != wn:
                    logger.warning(
                        "Журнал: в одной операции разные наряды (документ %s, дата %s): %r и %r",
                        row["doc_name"] or "",
                        date_only,
                        cur_wo,
                        wn,
                    )
            groups[key]["rows"].append(row)

        self._ops = list(groups.values())
        table = self.journal_table
        hh = table.horizontalHeader()
        prev_section = hh.sortIndicatorSection()
        prev_order = hh.sortIndicatorOrder()
        had_sort = table.isSortingEnabled()

        table.setSortingEnabled(False)
        table.setRowCount(0)

        for i, op in enumerate(self._ops):
            op_text = "Приход" if op["op_type"] == "IN" else "Выдача"
            wo = (op.get("work_order_no") or "").strip()
            n_pos = len(op["rows"])
            n_units = _journal_operation_total_units(op["rows"])
            table.insertRow(i)
            table.setItem(i, 0, _journal_row_item(op["date"], i))
            table.setItem(i, 1, _journal_row_item(op_text, i))
            table.setItem(i, 2, _journal_row_item(op["doc_name"] or "", i))
            table.setItem(i, 3, _journal_row_item(wo, i))
            cnt_it = _IntSortTableItem(str(n_pos))
            cnt_it.setData(Qt.ItemDataRole.UserRole, i)
            table.setItem(i, 4, cnt_it)
            units_it = _IntSortTableItem(str(n_units))
            units_it.setData(Qt.ItemDataRole.UserRole, i)
            table.setItem(i, 5, units_it)
            table.setItem(i, 6, _journal_row_item(op["unit_name"], i))

        table.setSortingEnabled(True)
        if had_sort and self._ops and 0 <= prev_section < table.columnCount():
            _safe_sort_table_widget(table, prev_section, prev_order)

        self._apply_journal_filter()

    def _apply_journal_filter(self):
        text = self.journal_search_edit.text().strip().lower()
        table = self.journal_table
        for r in range(table.rowCount()):
            it0 = table.item(r, 0)
            if not it0:
                continue
            raw = it0.data(Qt.ItemDataRole.UserRole)
            try:
                op_idx = int(raw) if raw is not None else -1
            except (TypeError, ValueError):
                op_idx = -1
            if not (0 <= op_idx < len(self._ops)):
                continue
            op = self._ops[op_idx]
            if not text:
                table.setRowHidden(r, False)
                continue
            wo_low = (op.get("work_order_no") or "").lower()
            n_units = _journal_operation_total_units(op["rows"])
            n_pos = len(op["rows"])
            num_ok = False
            if text.isdigit():
                q = int(text)
                num_ok = q == n_units or q == n_pos
            def _row_matches_journal_search(row) -> bool:
                if text in (row["item_name"] or "").lower():
                    return True
                my = row["manufacture_year"]
                if my is not None and text == str(int(my)):
                    return True
                return False

            match = (
                text in (op["doc_name"] or "").lower()
                or text in wo_low
                or text in op["date"].lower()
                or num_ok
                or any(_row_matches_journal_search(row) for row in op["rows"])
            )
            table.setRowHidden(r, not match)

    def _confirm_journal_export_if_within_limit(
        self, date_from: str, date_to: str, unit_id: int | None
    ) -> bool:
        n = self.db.count_journal_rows(date_from=date_from, date_to=date_to, unit_id=unit_id)
        if n <= JOURNAL_EXPORT_ROW_LIMIT:
            return True
        reply = QMessageBox.question(
            self,
            "Экспорт журнала",
            f"По выбранным фильтрам записей: {n}. В файл попадут не более "
            f"{JOURNAL_EXPORT_ROW_LIMIT} (сначала самые новые по дате).\n\n"
            "Продолжить экспорт?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        return reply == QMessageBox.StandardButton.Yes

    def on_export_journal_excel(self):
        path, _ = QFileDialog.getSaveFileName(self, "Экспорт журнала", "", "Excel (*.xlsx)")
        if not path:
            return
        if not path.endswith(".xlsx"):
            path += ".xlsx"
        date_from = self.date_from_edit.getDate().toString("yyyy-MM-dd")
        date_to = self.date_to_edit.getDate().toString("yyyy-MM-dd")
        unit_id = self.filter_unit_combo.currentData()
        if not self._confirm_journal_export_if_within_limit(date_from, date_to, unit_id):
            return
        if _export_journal_excel(self.db, path, date_from, date_to, unit_id):
            QMessageBox.information(self, "Экспорт", "Журнал экспортирован в Excel.")
        else:
            QMessageBox.warning(self, "Ошибка", "Не удалось экспортировать. Установите: pip install openpyxl")

    def on_export_journal_pdf(self):
        path, _ = QFileDialog.getSaveFileName(self, "Экспорт журнала", "", "PDF (*.pdf)")
        if not path:
            return
        if not path.endswith(".pdf"):
            path += ".pdf"
        date_from = self.date_from_edit.getDate().toString("yyyy-MM-dd")
        date_to = self.date_to_edit.getDate().toString("yyyy-MM-dd")
        unit_id = self.filter_unit_combo.currentData()
        if not self._confirm_journal_export_if_within_limit(date_from, date_to, unit_id):
            return
        if _export_journal_pdf(self.db, path, date_from, date_to, unit_id):
            QMessageBox.information(self, "Экспорт", "Журнал экспортирован в PDF.")
        else:
            QMessageBox.warning(self, "Ошибка", "Не удалось экспортировать. Установите: pip install reportlab")


class BasketDialog(QDialog):
    """Модальное окно корзины: просмотр позиций, редактирование, проведение операции."""

    def __init__(
        self,
        basket: list[dict],
        db: DatabaseManager,
        op_type: str,
        units: list,
        preselect_unit_id: int | None = None,
        work_order_name: str | None = None,
        work_order_id: int | None = None,
        parent=None,
    ):
        super().__init__(parent)
        self.setObjectName("BasketDialog")
        self._basket_ref = basket
        self._basket = copy.deepcopy(basket)
        self.db = db
        self._op_type = op_type
        self._units = units
        self._preselect_unit_id = preselect_unit_id
        self._work_order_name = work_order_name
        self._work_order_id = work_order_id

        self.setWindowTitle("Корзина операции")
        self.setMinimumWidth(780)
        self.setMinimumHeight(560)
        self._build_ui()
        self._refresh()

    def _sync_basket_to_ref(self) -> None:
        """Записать текущую корзину в список вкладки (копия при открытии иначе расходится при удалении ✕)."""
        self._basket_ref.clear()
        self._basket_ref.extend(copy.deepcopy(p) for p in self._basket)

    def _build_ui(self):
        if self._op_type == "IN":
            op_text = "ПРИХОД"
        else:
            op_text = "ВЫДАЧА"

        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        header_frame = QFrame()
        header_frame.setObjectName("BasketHeaderIn" if self._op_type == "IN" else "BasketHeaderOut")
        header_frame.setFixedHeight(72)
        header_layout = QHBoxLayout(header_frame)
        header_layout.setContentsMargins(24, 0, 24, 0)
        header_layout.setSpacing(14)

        badge = QLabel(op_text)
        badge.setObjectName("BasketBadgeIn" if self._op_type == "IN" else "BasketBadgeOut")
        badge.setFixedHeight(26)
        badge.setAlignment(Qt.AlignmentFlag.AlignCenter)

        title_lbl = QLabel("Корзина операции")
        title_lbl.setObjectName("BasketTitleLbl")

        self.count_lbl = QLabel("")
        self.count_lbl.setObjectName("BasketCountLbl")

        header_layout.addWidget(badge)
        header_layout.addWidget(title_lbl)
        header_layout.addWidget(self.count_lbl)
        if self._work_order_name:
            wo_lbl = QLabel(f"  ·  Наряд: {self._work_order_name}")
            wo_lbl.setObjectName("BasketCountLbl")
            header_layout.addWidget(wo_lbl)
        header_layout.addStretch()
        root.addWidget(header_frame)

        content = QWidget()
        content.setObjectName("BasketContent")
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(24, 20, 24, 16)
        content_layout.setSpacing(16)

        # Форма: документ + подразделение
        form_frame = QFrame()
        form_frame.setObjectName("BasketFormFrame")
        form_frame.setFixedHeight(78)
        form_layout = QHBoxLayout(form_frame)
        form_layout.setContentsMargins(16, 10, 16, 10)
        form_layout.setSpacing(24)
        form_layout.setAlignment(Qt.AlignmentFlag.AlignVCenter)

        doc_col = QVBoxLayout()
        doc_col.setSpacing(4)
        doc_col.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        doc_lbl = QLabel("Документ *")
        doc_lbl.setObjectName("BasketFormLbl")
        self.doc_edit = LineEdit()
        self.doc_edit.setPlaceholderText("Введите № учётного документа")
        doc_col.addWidget(doc_lbl)
        doc_col.addWidget(self.doc_edit)

        unit_col = QVBoxLayout()
        unit_col.setSpacing(4)
        unit_col.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        unit_lbl_text = "От подразделения *" if self._op_type == "IN" else "В подразделение *"
        unit_lbl = QLabel(unit_lbl_text)
        unit_lbl.setObjectName("BasketFormLbl")
        self.unit_combo = ComboBox()
        self.unit_combo.setMinimumWidth(200)
        for u in self._units:
            self.unit_combo.addItem(u["name"], None, u["id"])
        if self._preselect_unit_id is not None:
            idx = self.unit_combo.findData(self._preselect_unit_id)
            if idx >= 0:
                self.unit_combo.setCurrentIndex(idx)
        unit_col.addWidget(unit_lbl)
        unit_col.addWidget(self.unit_combo)

        form_layout.addLayout(doc_col, 1)
        form_layout.addLayout(unit_col)
        content_layout.addWidget(form_frame)

        # Таблица
        self.table = _create_fluent_table(self, 6, default_row_height=40)
        self.table.setHorizontalHeaderLabels(
            ["Название", "Размер", "Н/Н (полный)", "Кол-во / S/N", "Год вып.", ""]
        )
        h = self.table.horizontalHeader()
        h.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        h.setSectionResizeMode(1, QHeaderView.ResizeMode.Fixed)
        h.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        h.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        h.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        h.setSectionResizeMode(5, QHeaderView.ResizeMode.Fixed)
        self.table.setColumnWidth(1, 120)
        self.table.setColumnWidth(4, 72)
        self.table.setColumnWidth(5, 44)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        content_layout.addWidget(self.table, 1)

        # Empty state
        self.empty_widget = QFrame()
        self.empty_widget.setObjectName("BasketEmptyFrame")
        empty_layout = QVBoxLayout(self.empty_widget)
        empty_layout.setContentsMargins(0, 40, 0, 40)
        empty_lbl = QLabel("Корзина пуста")
        empty_lbl.setObjectName("BasketEmptyLbl")
        empty_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        sub_lbl = QLabel("Добавьте товары из поиска")
        sub_lbl.setObjectName("BasketEmptySubLbl")
        sub_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        empty_layout.addWidget(empty_lbl)
        empty_layout.addWidget(sub_lbl)
        content_layout.addWidget(self.empty_widget)

        root.addWidget(content, 1)

        # 3. Нижняя панель с кнопками
        footer_frame = QFrame()
        footer_frame.setObjectName("BasketFooterFrame")
        footer_frame.setFixedHeight(64)
        footer_layout = QHBoxLayout(footer_frame)
        footer_layout.setContentsMargins(24, 0, 24, 0)
        footer_layout.setSpacing(10)

        self.clear_btn = PushButton("Очистить")
        self.clear_btn.setObjectName("ClearBtn")
        self.post_btn = PushButton("Провести операцию →")
        self.post_btn.setObjectName("PostBtnIn" if self._op_type == "IN" else "PostBtnOut")
        close_btn = PushButton("Отмена")
        _bf_h = 32
        for btn in (self.clear_btn, close_btn, self.post_btn):
            btn.setFixedHeight(_bf_h)
        _bf_align = Qt.AlignmentFlag.AlignVCenter
        footer_layout.addWidget(self.clear_btn, 0, _bf_align)
        footer_layout.addStretch()
        footer_layout.addWidget(close_btn, 0, _bf_align)
        footer_layout.addWidget(self.post_btn, 0, _bf_align)
        root.addWidget(footer_frame)

        self.clear_btn.clicked.connect(self._on_clear)
        self.post_btn.clicked.connect(self._on_post)
        close_btn.clicked.connect(self.reject)

    def _refresh(self):
        self.table.setRowCount(0)
        has_items = bool(self._basket)
        self.table.setVisible(has_items)
        self.empty_widget.setVisible(not has_items)
        self.post_btn.setEnabled(has_items)
        self.clear_btn.setEnabled(has_items)

        n = len(self._basket)
        u = _basket_total_units(self._basket)
        self.count_lbl.setText(f"— {u} ед. · {n} поз." if n else "")

        for i, pos in enumerate(self._basket):
            self.table.insertRow(i)
            self.table.setRowHeight(i, 40)
            self.table.setItem(i, 0, QTableWidgetItem(pos["item_name"]))
            self.table.setItem(i, 1, QTableWidgetItem(_size_display(pos.get("size_name"))))
            self.table.setItem(i, 2, QTableWidgetItem(pos["full_code"] or ""))
            val = pos["sn"] if pos["item_type"] == "serial" else str(pos["qty"])
            qty_item = QTableWidgetItem(val)
            qty_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            self.table.setItem(i, 3, qty_item)
            if pos["item_type"] == "serial":
                my = pos.get("manufacture_year")
                yr_txt = str(int(my)) if my is not None else "—"
            else:
                yr_txt = "—"
            yr_it = QTableWidgetItem(yr_txt)
            yr_it.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            self.table.setItem(i, 4, yr_it)
            del_btn = PushButton("✕")
            del_btn.setObjectName("DelItemBtn")
            del_btn.setFixedSize(24, 24)
            del_btn.clicked.connect(lambda _, idx=i: self._remove_item(idx))
            container = QWidget()
            c_layout = QHBoxLayout(container)
            c_layout.setContentsMargins(0, 0, 0, 0)
            c_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)
            c_layout.addWidget(del_btn)
            self.table.setCellWidget(i, 5, container)

    def _remove_item(self, idx: int):
        if 0 <= idx < len(self._basket):
            self._basket.pop(idx)
            self._sync_basket_to_ref()
            self._refresh()

    def _on_clear(self):
        if not self._basket:
            return
        reply = QMessageBox.question(
            self, "Очистить корзину", "Удалить все позиции из корзины?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply == QMessageBox.StandardButton.Yes:
            self._basket.clear()
            self._basket_ref.clear()
            self._refresh()

    def _on_post(self):
        if not self._basket:
            QMessageBox.warning(self, "Ошибка", "Корзина пуста.")
            return

        doc_name = self.doc_edit.text().strip()
        if not doc_name:
            QMessageBox.warning(self, "Ошибка", "Введите номер учётного документа.")
            self.doc_edit.setFocus()
            return

        unit_id = self.unit_combo.currentData()
        if unit_id is None:
            QMessageBox.warning(self, "Ошибка", "Выберите подразделение.")
            return

        self.post_btn.setEnabled(False)

        # ── Предварительная проверка ──
        errors = []
        for pos in self._basket:
            vid = pos["variant_id"]
            if pos["item_type"] == "qty":
                if self._op_type == "OUT":
                    current = self.db.get_qty_stock(vid)
                    if current < pos["qty"]:
                        errors.append(
                            f"«{pos['item_name']} / {_size_display(pos.get('size_name'))}»: "
                            f"запрошено {pos['qty']}, на складе {current}"
                        )
            else:
                sn = pos["sn"]
                if self._op_type == "IN":
                    if self.db.serial_exists_for_variant(vid, sn):
                        errors.append(
                            f"S/N «{sn}» уже числится на складе по этой позиции (н/н)"
                        )
                else:
                    if not self.db.serial_exists_for_variant(vid, sn):
                        errors.append(f"S/N «{sn}» не найден на складе")

        if errors:
            self.post_btn.setEnabled(True)
            QMessageBox.warning(
                self, "Ошибки в позициях",
                "Невозможно провести операцию:\n\n" + "\n".join(f"• {e}" for e in errors),
            )
            return

        try:
            self.db.post_operation(self._basket, self._op_type, unit_id, doc_name,
                                   work_order_id=self._work_order_id)
        except Exception as e:
            logger.exception("Post operation failed: %s", e)
            self.post_btn.setEnabled(True)
            QMessageBox.warning(self, "Ошибка БД", f"Не удалось провести операцию:\n{e}")
            return

        self._basket_ref.clear()
        n = len(self._basket)
        u = _basket_total_units(self._basket)
        QMessageBox.information(self, "Успех", f"Операция проведена: {u} ед. ({n} поз.)")
        self.accept()


class OperationsTab(QWidget):
    """Вкладка проведения операций: поддерживает несколько наименований в одной операции."""

    # Структура позиции в корзине
    # {variant_id, item_name, full_code, size_name, item_type, qty, sn}

    def __init__(self, db: DatabaseManager, stock_tab_updater, refresh_journal=None, refresh_work_orders=None, parent=None):
        super().__init__(parent)
        self.db = db
        self.stock_tab_updater = stock_tab_updater
        self.refresh_journal = refresh_journal
        self.refresh_work_orders = refresh_work_orders
        self.selected_variant = None
        self._search_rows = []
        self._basket: list[dict] = []
        self._units: list = []
        self._build_ui()
        self.load_units()

    # ── UI ──────────────────────────────────────────────────────────────────

    def _build_ui(self):
        root = QVBoxLayout(self)
        root.setContentsMargins(24, 20, 24, 20)
        root.setSpacing(12)

        # ── Строка: тип операции + наряд + корзина ──
        op_bar = QHBoxLayout()
        self.op_segment = OpTypeSegmentedWidget(self)
        self.op_segment.addItem("in", "ПРИХОД")
        self.op_segment.addItem("out", "ВЫДАЧА")
        self.op_segment.setCurrentItem("in")
        self.op_segment.setFixedHeight(32)
        self.op_segment.setSizePolicy(QSizePolicy.Policy.Minimum, QSizePolicy.Policy.Fixed)
        op_bar.addWidget(self.op_segment, alignment=Qt.AlignmentFlag.AlignVCenter)
        op_bar.addSpacing(12)
        self.wo_combo = ComboBox()
        self.wo_combo.setMinimumWidth(220)
        op_bar.addWidget(_fluent_caption_label("Наряд:", self.wo_combo))
        op_bar.addWidget(self.wo_combo, 1)
        self.wo_load_btn = PushButton("Загрузить")
        op_bar.addWidget(self.wo_load_btn, 0, Qt.AlignmentFlag.AlignVCenter)
        op_bar.addSpacing(12)
        self.basket_btn = PushButton("Корзина")
        self.basket_btn.setObjectName("BasketBtn")
        self.basket_btn.setMinimumWidth(200)
        self.basket_btn.setSizePolicy(QSizePolicy.Policy.Minimum, QSizePolicy.Policy.Fixed)
        op_bar.addWidget(self.basket_btn, 0, Qt.AlignmentFlag.AlignVCenter)
        root.addLayout(op_bar)

        # ── Поиск ──
        search_row = QHBoxLayout()
        search_row.setSpacing(8)
        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("Название или Н/Н код\u2026")
        search_row.addWidget(_fluent_caption_label("Поиск:", self.search_edit))
        search_row.addWidget(self.search_edit, 1)
        root.addLayout(search_row)

        self.results_table = _create_fluent_table(self, 4)
        self.results_table.setHorizontalHeaderLabels(["Код", "Название", "Размер", "Наличие"])
        hh = self.results_table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        hh.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        hh.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        self.results_table.setColumnWidth(2, 120)
        self.results_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.results_table.setSortingEnabled(True)
        self._results_sort_column = 0
        self._results_sort_order = Qt.SortOrder.AscendingOrder
        hh.sectionClicked.connect(self._on_results_header_clicked)
        root.addWidget(self.results_table, 1)

        # ── Панель добавления выбранного товара ──
        add_panel = QFrame()
        add_panel.setObjectName("AddPanel")
        add_layout = QVBoxLayout(add_panel)
        add_layout.setContentsMargins(12, 10, 12, 10)
        add_layout.setSpacing(8)

        self.selected_label = QLabel("Выберите товар из результатов поиска")
        self.selected_label.setObjectName("SelectedLabel")
        self.selected_label.setWordWrap(True)
        add_layout.addWidget(self.selected_label)

        qty_sn_row = QHBoxLayout()
        qty_sn_row.setSpacing(8)

        # Лейбл + счётчик количества (виджет [−] число [+])
        self.qty_spin = SpinBox()
        self.qty_spin.setRange(1, 1_000_000)
        self.qty_spin.setValue(1)
        self.qty_spin.setFixedWidth(120)
        self.qty_label = _fluent_caption_label("Количество:", self.qty_spin)
        qty_pair = QWidget()
        qty_pair.setObjectName("QtyPair")
        qty_pair_layout = QHBoxLayout(qty_pair)
        qty_pair_layout.setContentsMargins(0, 0, 0, 0)
        qty_pair_layout.setSpacing(6)
        qty_pair_layout.addWidget(self.qty_label)
        qty_pair_layout.addWidget(self.qty_spin)

        self.sn_edit = LineEdit()
        self.sn_edit.setPlaceholderText("S/N или несколько через запятую")
        self.sn_label = _fluent_caption_label("S/N:", self.sn_edit)
        self.year_edit = LineEdit()
        _configure_manufacture_year_line_edit(self.year_edit)
        self.year_edit.setFixedWidth(64)
        self.year_edit.setToolTip(
            "Необязательно. До 4 цифр. Один год для всех S/N в этой партии (через запятую)."
        )
        self.year_label = _fluent_caption_label("Год выпуска:", self.year_edit)
        self._sn_available = []
        self._sn_selected = []
        self.sn_dropdown_btn = PushButton("Выбрать заводские номера")
        self.sn_dropdown_btn.setObjectName("SnDropdownBtn")
        self.sn_dropdown_btn.setMinimumWidth(220)
        self.sn_dropdown_btn.setMaximumHeight(32)
        self.sn_dropdown_btn.clicked.connect(self._on_sn_dropdown_clicked)
        self.add_btn = PushButton("+ Добавить в корзину")
        self.add_btn.setEnabled(False)
        self.add_btn.setMinimumWidth(180)

        qty_sn_row.addWidget(qty_pair)
        qty_sn_row.addSpacing(4)
        qty_sn_row.addWidget(self.sn_label)
        qty_sn_row.addWidget(self.sn_edit, 1)
        qty_sn_row.addWidget(self.year_label)
        qty_sn_row.addWidget(self.year_edit)
        qty_sn_row.addWidget(self.sn_dropdown_btn, 1)
        qty_sn_row.addSpacing(8)
        qty_sn_row.addWidget(self.add_btn)
        add_layout.addLayout(qty_sn_row)
        root.addWidget(add_panel)

        # Сигналы
        self.search_edit.returnPressed.connect(self._flush_live_search)
        self.search_edit.textChanged.connect(self._on_search_text_changed)
        self.results_table.cellClicked.connect(self.on_result_clicked)
        self.results_table.itemActivated.connect(self._on_result_activated)
        self.add_btn.clicked.connect(self.on_add_to_basket)
        _qty_le = self.qty_spin.lineEdit()
        if _qty_le is not None:
            _qty_le.returnPressed.connect(self.on_add_to_basket)
        self.sn_edit.returnPressed.connect(self.on_add_to_basket)
        self.year_edit.returnPressed.connect(self.on_add_to_basket)
        self.basket_btn.clicked.connect(self._open_basket)
        self.op_segment.currentItemChanged.connect(lambda _k: self._on_op_type_changed())
        self.wo_load_btn.clicked.connect(self._on_load_from_work_order)

        self._set_input_mode(None)
        self._update_basket_btn()
        self._reload_work_orders()

    # ── Helpers ─────────────────────────────────────────────────────────────

    def load_units(self):
        self._units = list(self.db.get_units())

    def repaint_search_for_theme(self) -> None:
        """Обновить цвета колонки «Остаток» после смены светлой/тёмной темы."""
        if not self._search_rows:
            return
        if self.op_segment.currentRouteKey() == "out":
            self._refresh_results_table()
        else:
            self._do_search(self.search_edit.text().strip())

    def _on_results_header_clicked(self, section: int) -> None:
        """Колонка «Размер» не сортируется; остальные — запоминаем порядок. Отложенно, без рекурсии с Qt."""
        def _apply() -> None:
            hh = self.results_table.horizontalHeader()
            if section == 2:
                _safe_sort_table_widget(
                    self.results_table,
                    self._results_sort_column,
                    self._results_sort_order,
                )
                return
            self._results_sort_column = hh.sortIndicatorSection()
            self._results_sort_order = hh.sortIndicatorOrder()

        QTimer.singleShot(0, _apply)

    def _reload_work_orders(self):
        self.wo_combo.clear()
        self.wo_combo.addItem("— без наряда —", None, None)
        for wo in self.db.get_work_orders_brief():
            status_mark = ""
            if wo["status"] == "реализован":
                status_mark = " ✓"
            elif wo["status"] == "реализован частично":
                status_mark = " ◐"
            label = f"{wo['order_no']}"
            if wo["unit_name"]:
                label += f"  ({wo['unit_name']})"
            label += status_mark
            self.wo_combo.addItem(label, None, wo["id"])

    def _on_load_from_work_order(self):
        if self.op_segment.currentRouteKey() == "in":
            QMessageBox.information(self, "Наряд", "Загрузка из наряда доступна только в режиме «Выдача».")
            return
        wo_id = self.wo_combo.currentData()
        if wo_id is None:
            QMessageBox.warning(self, "Наряд", "Выберите наряд из списка.")
            return

        remaining = self.db.get_work_order_remaining_items(wo_id)
        pct = self.db.get_work_order_fulfillment_pct(wo_id)

        if not remaining:
            QMessageBox.information(
                self, "Наряд",
                f"Наряд реализован на {pct}%.\nНевыданных позиций нет.",
            )
            return

        qty_items = [pos for pos in remaining if pos["item_type"] == "qty"]
        serial_items = [pos for pos in remaining if pos["item_type"] == "serial"]

        info = f"Реализация наряда: {pct}%\n"
        if qty_items and serial_items:
            info += (
                f"Загружено {len(qty_items)} поз. (мат. средства).\n"
                f"Основные средства ({len(serial_items)} поз.) требуют ручного выбора S/N — добавьте их через поиск."
            )
        elif qty_items:
            info += f"Загружено {len(qty_items)} поз. в корзину."
        else:
            info += f"Основные средства ({len(serial_items)} поз.) требуют ручного выбора S/N — добавьте их через поиск."
        QMessageBox.information(self, "Наряд", info)

        for pos in qty_items:
            existing = next(
                (p for p in self._basket if p["variant_id"] == pos["variant_id"] and p["item_type"] == "qty"),
                None,
            )
            if existing:
                existing["qty"] += pos["qty"]
            else:
                self._basket.append(dict(pos))

        self._update_basket_btn()
        if self.op_segment.currentRouteKey() == "out":
            self._do_search(self.search_edit.text().strip())

    def _update_sn_dropdown_text(self):
        n = len(self._sn_selected)
        if n == 0:
            self.sn_dropdown_btn.setText("Выбрать заводские номера" if self._sn_available else "— нет на складе —")
        else:
            self.sn_dropdown_btn.setText(f"Выбрано: {n}")

    def _on_sn_dropdown_clicked(self):
        if not self._sn_available:
            return
        basket_sns = {p["sn"] for p in self._basket}
        available_to_show = [s for s in self._sn_available if s["factory_sn"] not in basket_sns]
        dlg = QDialog(self)
        dlg.setWindowTitle("Выберите S/N (галочками — несколько)")
        dlg.setMinimumSize(320, 360)
        layout = QVBoxLayout(dlg)
        if not available_to_show:
            _sn_empty = QLabel(
                "Все S/N по этой позиции уже в корзине.\n"
                "Удалите позиции из корзины, чтобы снова выбрать их здесь."
            )
            _sn_empty.setObjectName("JournalHint")
            _sn_empty.setWordWrap(True)
            layout.addWidget(_sn_empty)
            btn_close = PushButton("Закрыть")
            btn_close.clicked.connect(dlg.accept)
            layout.addWidget(btn_close)
        else:
            lst = ListWidget()
            _style_fluent_list_frame(lst)
            lst.setSelectionMode(QAbstractItemView.SelectionMode.NoSelection)
            for s in available_to_show:
                it = QListWidgetItem(s["factory_sn"])
                it.setFlags(it.flags() | Qt.ItemFlag.ItemIsUserCheckable)
                it.setCheckState(
                    Qt.CheckState.Checked if any(x["factory_sn"] == s["factory_sn"] for x in self._sn_selected)
                    else Qt.CheckState.Unchecked
                )
                it.setData(Qt.ItemDataRole.UserRole, dict(s))
                lst.addItem(it)
            layout.addWidget(lst)
            btn_ok = PrimaryPushButton("Готово")
            btn_ok.setDefault(True)
            def on_ok():
                self._sn_selected = []
                for i in range(lst.count()):
                    it = lst.item(i)
                    if it.checkState() == Qt.CheckState.Checked:
                        self._sn_selected.append(it.data(Qt.ItemDataRole.UserRole))
                self._update_sn_dropdown_text()
                dlg.accept()
            btn_ok.clicked.connect(on_ok)
            layout.addWidget(btn_ok)
        dlg.exec()

    def _set_input_mode(self, item_type: str | None):
        is_qty   = item_type == "qty"
        is_sn    = item_type == "serial"
        is_out   = self.op_segment.currentRouteKey() == "out"

        # Количество — только для Мат. средств
        self.qty_label.setVisible(is_qty or item_type is None)
        self.qty_spin.setVisible(is_qty or item_type is None)
        self.qty_label.setEnabled(is_qty)
        self.qty_spin.setEnabled(is_qty)

        if is_qty:
            self._update_qty_spin_max()

        # S/N: при ВЫДАЧЕ — кнопка «выпадающий список» с чекбоксами, при ПРИХОДЕ — текстовый ввод
        use_combo = is_sn and is_out
        self.sn_label.setVisible(is_sn or item_type is None)
        self.sn_label.setEnabled(is_sn)
        self.sn_edit.setVisible(is_sn and not use_combo)
        self.sn_edit.setEnabled(is_sn and not use_combo)
        if is_sn and not use_combo:
            self.sn_edit.setPlaceholderText("S/N или несколько через запятую")
        self.sn_dropdown_btn.setVisible(use_combo)
        self.sn_dropdown_btn.setEnabled(use_combo)

        show_year = is_sn and not is_out
        self.year_label.setVisible(show_year or item_type is None)
        self.year_edit.setVisible(show_year or item_type is None)
        self.year_label.setEnabled(show_year)
        self.year_edit.setEnabled(show_year)

        self.add_btn.setEnabled(item_type is not None)

    def _update_qty_spin_max(self):
        """Ограничить максимум счётчика доступным остатком при ВЫДАЧЕ (склад минус уже в корзине)."""
        if self.selected_variant is None or self.selected_variant.get("item_type") != "qty":
            self.qty_spin.setRange(1, 1_000_000)
            return
        if self.op_segment.currentRouteKey() != "out":
            self.qty_spin.setRange(1, 1_000_000)
            return
        vid = self.selected_variant["variant_id"]
        stock = self.db.get_qty_stock(vid)
        in_basket = sum(p.get("qty", 0) for p in self._basket if p.get("variant_id") == vid)
        available = max(0, stock - in_basket)
        max_qty = max(1, available)
        self.qty_spin.setRange(1, max_qty)
        if self.qty_spin.value() > max_qty:
            self.qty_spin.setValue(max_qty)

    def _update_basket_btn(self):
        n = len(self._basket)
        u = _basket_total_units(self._basket)
        if n:
            self.basket_btn.setText(f"Корзина · {u} ед. · {n} поз.")
        else:
            self.basket_btn.setText("Корзина")
        self.basket_btn.setProperty("hasItems", "true" if n > 0 else "false")
        self.basket_btn.style().unpolish(self.basket_btn)
        self.basket_btn.style().polish(self.basket_btn)

    def _open_basket(self):
        op_type = "IN" if self.op_segment.currentRouteKey() == "in" else "OUT"
        wo_id = self.wo_combo.currentData()
        wo_unit_id = None
        wo_name = None
        if wo_id is not None:
            for wo in self.db.get_work_orders_brief():
                if wo["id"] == wo_id:
                    wo_unit_id = wo["unit_id"]
                    wo_name = wo["order_no"]
                    break
        dlg = BasketDialog(
            basket=self._basket,
            db=self.db,
            op_type=op_type,
            units=self._units,
            preselect_unit_id=wo_unit_id,
            work_order_name=wo_name,
            work_order_id=wo_id,
            parent=self,
        )
        result = dlg.exec()
        self._update_basket_btn()

        if result == QDialog.DialogCode.Accepted:
            self._basket.clear()
            self._update_basket_btn()
            self.search_edit.clear()
            self.results_table.setRowCount(0)
            self._search_rows = []
            self.selected_variant = None
            self.selected_label.setText("Выберите товар из результатов поиска")
            self._set_input_mode(None)
            self.sn_edit.clear()
            self.year_edit.clear()
            self._sn_available = []
            self._sn_selected = []
            self._update_sn_dropdown_text()
            self.qty_spin.setValue(1)
            self.load_units()
            self._reload_work_orders()
            if callable(self.refresh_journal):
                self.refresh_journal()
            if callable(self.refresh_work_orders):
                self.refresh_work_orders()
            self.stock_tab_updater()
        else:
            self._refresh_results_table()

    # ── Slots ────────────────────────────────────────────────────────────────

    def _do_search(self, text: str = ""):
        """Основная логика поиска. Вызывается явно или при автофильтрации."""
        is_out = self.op_segment.currentRouteKey() == "out"
        rows = self.db.search_variants(text, only_in_stock=is_out)
        rows = [dict(r) for r in rows]
        self.results_table.setSortingEnabled(False)
        self.results_table.setRowCount(0)
        self._search_rows = rows

        for i, row in enumerate(rows):
            self.results_table.insertRow(i)
            self.results_table.setItem(i, 0, _CodeSortTableItem(row["full_code"] or ""))
            self.results_table.setItem(i, 1, QTableWidgetItem(row["item_name"] or ""))
            self.results_table.setItem(i, 2, QTableWidgetItem(_size_display(row["size_name"])))

            stock_val = row["stock_value"] or 0
            stock_item = QTableWidgetItem(str(stock_val))
            stock_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            if is_out:
                stock_item.setForeground(_theme_color("success") if stock_val > 0 else _theme_color("danger"))
            else:
                stock_item.setForeground(_theme_color("muted"))
            self.results_table.setItem(i, 3, stock_item)
            self.results_table.item(i, 0).setData(Qt.ItemDataRole.UserRole, row["variant_id"])

        self.results_table.setSortingEnabled(True)

        self.selected_variant = None
        self.selected_label.setText("Выберите товар из результатов поиска")
        self._set_input_mode(None)

    def _refresh_results_table(self):
        """Обновить таблицу в реальном времени: в режиме ВЫДАЧА показывать доступный остаток (склад минус корзина), строку скрывать только когда остаток 0."""
        if not self._search_rows:
            return
        if self.op_segment.currentRouteKey() != "out":
            return
        # Сколько каждого варианта уже в корзине (для qty — сумма qty, для serial — количество S/N)
        basket_by_variant = {}
        for p in self._basket:
            vid = p.get("variant_id")
            if vid is not None:
                basket_by_variant[vid] = basket_by_variant.get(vid, 0) + p.get("qty", 1)

        visible_rows = []
        for row in self._search_rows:
            vid = row["variant_id"]
            stock = row.get("stock_value") or 0
            in_basket = basket_by_variant.get(vid, 0)
            display_stock = max(0, stock - in_basket)
            if display_stock <= 0:
                continue
            visible_rows.append({**row, "stock_value": display_stock})

        visible_variant_ids = {r["variant_id"] for r in visible_rows}

        self.results_table.clearSelection()
        self.results_table.setSortingEnabled(False)
        self.results_table.setRowCount(0)
        for i, row in enumerate(visible_rows):
            self.results_table.insertRow(i)
            self.results_table.setItem(i, 0, _CodeSortTableItem(row["full_code"] or ""))
            self.results_table.setItem(i, 1, QTableWidgetItem(row["item_name"] or ""))
            self.results_table.setItem(i, 2, QTableWidgetItem(_size_display(row["size_name"])))
            stock_val = row["stock_value"]
            stock_item = QTableWidgetItem(str(stock_val))
            stock_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            stock_item.setForeground(_theme_color("success") if stock_val > 0 else _theme_color("danger"))
            self.results_table.setItem(i, 3, stock_item)
            self.results_table.item(i, 0).setData(Qt.ItemDataRole.UserRole, row["variant_id"])
        self.results_table.setSortingEnabled(True)
        _safe_sort_table_widget(
            self.results_table,
            self._results_sort_column,
            self._results_sort_order,
        )

        if self.selected_variant and self.selected_variant["variant_id"] not in visible_variant_ids:
            self.results_table.clearSelection()
            if self.search_edit.isVisible():
                self.search_edit.setFocus()
            elif self.add_btn.isVisible():
                self.add_btn.setFocus()
            self.selected_variant = None
            self.selected_label.setText("Выберите товар из результатов поиска")
            self._set_input_mode(None)

    def _ensure_live_search_timer(self) -> None:
        if not hasattr(self, "_live_search_timer"):
            self._live_search_timer = QTimer(self)
            self._live_search_timer.setSingleShot(True)
            self._live_search_timer.setInterval(250)
            self._live_search_timer.timeout.connect(self._on_live_search_timeout)

    def _on_search_text_changed(self, _text: str) -> None:
        """Поиск при вводе (ПРИХОД и ВЫДАЧА), с дебаунсом."""
        self._ensure_live_search_timer()
        self._live_search_timer.start()

    def _flush_live_search(self) -> None:
        """Enter — выполнить поиск сразу, без ожидания таймера."""
        if hasattr(self, "_live_search_timer"):
            self._live_search_timer.stop()
        self._on_live_search_timeout()

    def _on_live_search_timeout(self) -> None:
        text = self.search_edit.text().strip()
        if self.op_segment.currentRouteKey() == "in" and not text:
            self.results_table.setRowCount(0)
            self._search_rows = []
            self.selected_variant = None
            self.selected_label.setText("Выберите товар из результатов поиска")
            self._set_input_mode(None)
            return
        self._do_search(text)

    def _on_op_type_changed(self):
        """При переключении типа операции — обновляем таблицу."""
        if self.op_segment.currentRouteKey() == "out":
            # ВЫДАЧА: сразу показываем весь склад
            self._do_search(self.search_edit.text().strip())
        else:
            # ПРИХОД: очищаем, ждём ввода от пользователя
            self.results_table.setRowCount(0)
            self._search_rows = []
            self.selected_variant = None
            self.selected_label.setText("Выберите товар из результатов поиска")
            self._set_input_mode(None)

    def on_result_clicked(self, row: int, _col: int):
        """Выбор строки мышью — без автопереноса фокуса на количество/S/N."""
        self._select_result_row(row, focus_input=False)

    def _on_result_activated(self, item: QTableWidgetItem):
        """Enter или двойной клик по строке — выбор и фокус на количество или S/N."""
        self._select_result_row(item.row(), focus_input=True)

    def _select_result_row(self, row: int, *, focus_input: bool) -> None:
        if row < 0:
            return
        it = self.results_table.item(row, 0)
        if not it:
            return
        variant_id = it.data(Qt.ItemDataRole.UserRole)
        if variant_id is None:
            return
        vrow = next((r for r in self._search_rows if r["variant_id"] == variant_id), None)
        if not vrow:
            return
        self.selected_variant = vrow
        type_text = "Мат. средства" if vrow["item_type"] == "qty" else "Основные средства"
        self.selected_label.setText(
            f"{vrow['item_name']}  |  {_size_display(vrow['size_name'])}  |  {vrow['full_code']}  ({type_text})"
        )
        self._set_input_mode(vrow["item_type"])
        if vrow["item_type"] == "qty":
            self.qty_spin.setValue(1)
            self._update_qty_spin_max()
        elif self.op_segment.currentRouteKey() == "out":
            # ВЫДАЧА + серийный: все S/N по изделию (все варианты), список с чекбоксами в выпадающем окне
            serials = self.db.get_serials_for_item(vrow["item_id"])
            self._sn_available = [dict(s) for s in serials]
            self._sn_selected = []
            self._update_sn_dropdown_text()
            if not self._sn_available:
                self.add_btn.setEnabled(False)
        else:
            self.sn_edit.clear()
        if focus_input:
            QTimer.singleShot(0, self._focus_input_after_result_row)

    def _focus_input_after_result_row(self) -> None:
        """После активации строки (Enter) — фокус на количество, поле S/N или кнопку выбора S/N."""
        if self.selected_variant is None:
            return
        it = self.selected_variant["item_type"]
        if it == "qty":
            self.qty_spin.setFocus(Qt.FocusReason.TabFocusReason)
        elif it == "serial":
            if self.op_segment.currentRouteKey() == "out":
                self.sn_dropdown_btn.setFocus(Qt.FocusReason.TabFocusReason)
            else:
                self.sn_edit.setFocus(Qt.FocusReason.TabFocusReason)

    def on_add_to_basket(self):
        if self.selected_variant is None:
            return
        vrow = self.selected_variant
        item_type = vrow["item_type"]

        if item_type == "qty":
            self.qty_spin.interpretText()
            qty = self.qty_spin.value()
            if qty <= 0:
                QMessageBox.warning(self, "Ошибка", "Количество должно быть больше 0.")
                return
            if self.op_segment.currentRouteKey() == "out":
                vid = vrow["variant_id"]
                stock = self.db.get_qty_stock(vid)
                in_basket = sum(p.get("qty", 0) for p in self._basket if p.get("variant_id") == vid)
                available = max(0, stock - in_basket)
                if qty > available:
                    QMessageBox.warning(
                        self, "Ошибка",
                        f"На складе доступно {available} шт. Нельзя добавить {qty}."
                    )
                    return
            self._basket.append({
                "variant_id": vrow["variant_id"],
                "item_name":  vrow["item_name"],
                "full_code":  vrow["full_code"],
                "size_name":  vrow["size_name"],
                "item_type":  "qty",
                "qty":        qty,
                "sn":         None,
            })
            self.qty_spin.setValue(1)
            self._update_qty_spin_max()
        else:
            # Серийный: источник S/N зависит от режима
            if self.op_segment.currentRouteKey() == "out":
                # ВЫДАЧА: добавляем все отмеченные галочками S/N
                if not self._sn_selected:
                    QMessageBox.warning(
                        self, "Ошибка",
                        "Откройте список S/N и отметьте галочками один или несколько номеров, затем нажмите «Готово».",
                    )
                    return
                already = {p["sn"] for p in self._basket}
                for rec in self._sn_selected:
                    sn = rec["factory_sn"]
                    if sn in already:
                        QMessageBox.warning(self, "Ошибка", f"S/N «{sn}» уже в корзине.")
                        return
                for rec in self._sn_selected:
                    my_o = rec["manufacture_year"]
                    self._basket.append({
                        "variant_id": rec["variant_id"],
                        "item_name":  vrow["item_name"],
                        "full_code":  rec["full_code"],
                        "size_name":  rec["size_name"],
                        "item_type":  "serial",
                        "qty":        1,
                        "sn":         rec["factory_sn"],
                        "manufacture_year": int(my_o) if my_o is not None else None,
                    })
                self._sn_selected = []
                self._update_sn_dropdown_text()
            else:
                sns = _split_serial_numbers_from_input(self.sn_edit.text())
                if not sns:
                    QMessageBox.warning(
                        self,
                        "Ошибка",
                        "Введите заводской номер (S/N) или несколько номеров через запятую.",
                    )
                    return
                seen_in_line: set[str] = set()
                for sn in sns:
                    if sn in seen_in_line:
                        QMessageBox.warning(
                            self,
                            "Ошибка",
                            f"S/N «{sn}» указан в строке несколько раз.",
                        )
                        return
                    seen_in_line.add(sn)
                basket_sns = {p["sn"] for p in self._basket if p.get("sn")}
                for sn in sns:
                    if sn in basket_sns:
                        QMessageBox.warning(
                            self,
                            "Ошибка",
                            f"S/N «{sn}» уже добавлен в эту операцию.",
                        )
                        return
                yr, yr_err = _optional_manufacture_year_from_line_edit(self.year_edit)
                if yr_err:
                    QMessageBox.warning(self, "Ошибка", yr_err)
                    return
                for sn in sns:
                    self._basket.append({
                        "variant_id": vrow["variant_id"],
                        "item_name":  vrow["item_name"],
                        "full_code":  vrow["full_code"],
                        "size_name":  vrow["size_name"],
                        "item_type":  "serial",
                        "qty":        1,
                        "sn":         sn,
                        "manufacture_year": yr,
                    })
                self.sn_edit.clear()
                self.year_edit.clear()

        self._update_basket_btn()
        self._refresh_results_table()
        QTimer.singleShot(0, self._focus_results_table_for_next_position)

    def _focus_results_table_for_next_position(self) -> None:
        """После добавления в корзину — фокус на таблицу для следующей позиции (Enter → кол-во → Enter)."""
        self.results_table.setFocus(Qt.FocusReason.TabFocusReason)


class WorkOrderDialog(QDialog):
    def __init__(self, db: DatabaseManager, parent=None, work_order: dict | None = None):
        super().__init__(parent)
        self.db = db
        self.work_order = work_order
        self.setWindowTitle("Редактировать наряд" if work_order else "Новый наряд")
        self.setMinimumWidth(540)
        self._build_ui()
        self._load_units()
        if work_order:
            self._fill_form(work_order)

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 16, 20, 16)
        layout.setSpacing(10)

        form = QFormLayout()
        form.setSpacing(8)

        self.order_no_edit = LineEdit()
        self.order_no_edit.setPlaceholderText("Например: НР-2026-001")
        form.addRow(_fluent_caption_label("Номер наряда:", self.order_no_edit), self.order_no_edit)

        self.unit_combo = ComboBox()
        self.unit_combo.addItem("— не выбрано —", None, None)
        form.addRow(_fluent_caption_label("Подразделение:", self.unit_combo), self.unit_combo)

        self.description_edit = LineEdit()
        self.description_edit.setPlaceholderText("Что нужно выдать со склада")
        form.addRow(_fluent_caption_label("Описание:", self.description_edit), self.description_edit)

        layout.addLayout(form)

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        cancel_btn = PushButton("Отмена")
        save_btn = PrimaryPushButton("Сохранить")
        save_btn.setDefault(True)
        cancel_btn.clicked.connect(self.reject)
        save_btn.clicked.connect(self.accept)
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(save_btn)
        layout.addLayout(btn_row)

    def _load_units(self):
        for row in self.db.get_units():
            self.unit_combo.addItem(row["name"], None, row["id"])

    def _fill_form(self, work_order: dict):
        self.order_no_edit.setText(work_order.get("order_no") or "")
        self.description_edit.setText(work_order.get("description") or "")
        unit_id = work_order.get("unit_id")
        idx_unit = self.unit_combo.findData(unit_id)
        self.unit_combo.setCurrentIndex(idx_unit if idx_unit >= 0 else 0)

    def get_data(self) -> tuple[str, int | None, str]:
        order_no = self.order_no_edit.text().strip()
        unit_id = self.unit_combo.currentData()
        description = self.description_edit.text().strip()
        return order_no, unit_id, description

    def accept(self):
        order_no, _unit_id, _description = self.get_data()
        if not order_no:
            QMessageBox.warning(self, "Ошибка", "Введите номер наряда.")
            return
        super().accept()


class WorkOrderItemsDialog(QDialog):
    def __init__(self, db: DatabaseManager, work_order: dict, parent=None):
        super().__init__(parent)
        self.db = db
        self.work_order = work_order
        self._search_rows: list[dict] = []
        self.setWindowTitle(f"Состав наряда: {work_order['order_no']}")
        self.setMinimumSize(900, 620)
        self._build_ui()
        self.reload_items()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 16, 20, 16)
        layout.setSpacing(10)

        note = QLabel(
            "Статус наряда считается по всем записям журнала «ВЫДАЧА», проведённым с привязкой к этому наряду. "
            "Ниже перечислены номера документов выдачи (каждая выдача может быть своим документом и датой)."
        )
        note.setObjectName("JournalHint")
        note.setWordWrap(True)
        layout.addWidget(note)

        docs_lbl = QLabel("Документы выдачи по наряду")
        docs_lbl.setObjectName("JournalHint")
        layout.addWidget(docs_lbl)

        self.docs_table = _create_fluent_table(self, 3)
        self.docs_table.setHorizontalHeaderLabels(["Номер документа", "Период", "Строк в журнале"])
        hd = self.docs_table.horizontalHeader()
        hd.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        hd.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        hd.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        self.docs_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.docs_table.setMaximumHeight(160)
        self.docs_table.setSizePolicy(
            QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Maximum
        )
        layout.addWidget(self.docs_table)

        top = QHBoxLayout()
        top.setSpacing(8)
        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("Название, Н/Н, размер\u2026")
        self.search_btn = PushButton("Найти")
        self.qty_spin = SpinBox()
        self.qty_spin.setRange(1, 1_000_000)
        self.qty_spin.setValue(1)
        self.qty_spin.setFixedWidth(110)
        self.add_btn = PushButton("Добавить позицию")
        top.addWidget(_fluent_caption_label("Поиск позиции:", self.search_edit))
        top.addWidget(self.search_edit, 1)
        top.addWidget(self.search_btn)
        top.addWidget(_fluent_caption_label("Кол-во:", self.qty_spin))
        top.addWidget(self.qty_spin)
        top.addWidget(self.add_btn)
        layout.addLayout(top)

        self.search_table = _create_fluent_table(self, 4)
        self.search_table.setHorizontalHeaderLabels(["Код", "Название", "Размер", "Тип"])
        hs = self.search_table.horizontalHeader()
        hs.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hs.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        hs.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        hs.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        self.search_table.setColumnWidth(2, 120)
        self.search_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.search_table.itemActivated.connect(self._on_search_row_activated)
        layout.addWidget(self.search_table, 1)

        lbl = QLabel("Позиции наряда")
        lbl.setObjectName("JournalHint")
        layout.addWidget(lbl)

        self.items_table = _create_fluent_table(self, 7)
        self.items_table.setHorizontalHeaderLabels(
            ["ID", "Код", "Название", "Размер", "Запрошено", "Выдано", "Осталось"]
        )
        hi = self.items_table.horizontalHeader()
        hi.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hi.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        hi.setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        hi.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        hi.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        hi.setSectionResizeMode(5, QHeaderView.ResizeMode.ResizeToContents)
        hi.setSectionResizeMode(6, QHeaderView.ResizeMode.ResizeToContents)
        self.items_table.setColumnWidth(3, 120)
        self.items_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        layout.addWidget(self.items_table, 1)

        btn_row = QHBoxLayout()
        self.edit_qty_btn = PrimaryPushButton("Изменить количество")
        self.remove_btn = PushButton("Удалить позицию")
        self.remove_btn.setObjectName("DangerBtn")
        close_btn = PushButton("Закрыть")
        btn_row.addWidget(self.edit_qty_btn)
        btn_row.addWidget(self.remove_btn)
        btn_row.addStretch()
        btn_row.addWidget(close_btn)
        layout.addLayout(btn_row)

        self.search_btn.clicked.connect(self.on_search)
        self.search_edit.returnPressed.connect(self.on_search)
        self.add_btn.clicked.connect(self.on_add_item)
        _wo_qty_le = self.qty_spin.lineEdit()
        if _wo_qty_le is not None:
            _wo_qty_le.returnPressed.connect(self.on_add_item)
        self.edit_qty_btn.clicked.connect(self.on_edit_qty)
        self.remove_btn.clicked.connect(self.on_remove_item)
        close_btn.clicked.connect(self.accept)

    def _on_search_row_activated(self, item: QTableWidgetItem) -> None:
        """Enter по строке поиска — выделить и перенести фокус на поле количества."""
        self.search_table.selectRow(item.row())
        QTimer.singleShot(0, self._focus_qty_spin_work_order)

    def _focus_qty_spin_work_order(self) -> None:
        self.qty_spin.setFocus(Qt.FocusReason.TabFocusReason)

    def on_search(self):
        text = self.search_edit.text().strip()
        self._search_rows = [dict(r) for r in self.db.search_variants(text, only_in_stock=False)]
        self.search_table.setRowCount(0)
        for i, row in enumerate(self._search_rows):
            self.search_table.insertRow(i)
            code_item = QTableWidgetItem(row["full_code"] or "")
            code_item.setData(Qt.ItemDataRole.UserRole, row["variant_id"])
            self.search_table.setItem(i, 0, code_item)
            self.search_table.setItem(i, 1, QTableWidgetItem(row["item_name"] or ""))
            self.search_table.setItem(i, 2, QTableWidgetItem(_size_display(row["size_name"])))
            self.search_table.setItem(i, 3, QTableWidgetItem("qty" if row["item_type"] == "qty" else "serial"))

    def _selected_variant_id(self) -> int | None:
        row = self.search_table.currentRow()
        if row < 0:
            return None
        item = self.search_table.item(row, 0)
        if not item:
            return None
        return item.data(Qt.ItemDataRole.UserRole)

    def on_add_item(self):
        variant_id = self._selected_variant_id()
        if variant_id is None:
            QMessageBox.warning(self, "Состав наряда", "Выберите позицию из результатов поиска.")
            return
        self.qty_spin.interpretText()
        qty = self.qty_spin.value()
        try:
            self.db.add_work_order_item(self.work_order["id"], variant_id, qty)
        except Exception as e:
            logger.warning("Add work order item failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось добавить позицию:\n{e}")
            return
        self.reload_items()
        QTimer.singleShot(0, self._focus_search_table_after_add)

    def _focus_search_table_after_add(self) -> None:
        self.search_table.setFocus(Qt.FocusReason.TabFocusReason)

    def reload_items(self):
        docs = self.db.get_work_order_issue_documents(self.work_order["id"])
        self.docs_table.setRowCount(0)
        for i, row in enumerate(docs):
            self.docs_table.insertRow(i)
            self.docs_table.setItem(i, 0, QTableWidgetItem(row["doc_name"] or ""))
            self.docs_table.setItem(
                i,
                1,
                QTableWidgetItem(
                    _format_work_order_doc_period(row.get("first_date"), row.get("last_date"))
                ),
            )
            self.docs_table.setItem(
                i, 2, QTableWidgetItem(str(int(row.get("op_lines") or 0)))
            )

        items = [dict(r) for r in self.db.get_work_order_items(self.work_order["id"])]
        issued = self.db.get_work_order_item_issue_stats(self.work_order["id"])
        self.items_table.setRowCount(0)
        for i, row in enumerate(items):
            self.items_table.insertRow(i)
            id_item = QTableWidgetItem(str(row["id"]))
            id_item.setData(Qt.ItemDataRole.UserRole, row["id"])
            self.items_table.setItem(i, 0, id_item)
            self.items_table.setItem(i, 1, QTableWidgetItem(row["full_code"] or ""))
            self.items_table.setItem(i, 2, QTableWidgetItem(row["item_name"] or ""))
            self.items_table.setItem(i, 3, QTableWidgetItem(_size_display(row["size_name"])))
            req = int(row["requested_qty"] or 0)
            done = int(issued.get(row["variant_id"], 0))
            left = max(0, req - done)
            self.items_table.setItem(i, 4, QTableWidgetItem(str(req)))
            done_item = QTableWidgetItem(str(done))
            if done >= req and req > 0:
                done_item.setForeground(_theme_color("success"))
            self.items_table.setItem(i, 5, done_item)
            left_item = QTableWidgetItem(str(left))
            if left > 0:
                left_item.setForeground(_theme_color("danger"))
            self.items_table.setItem(i, 6, left_item)
        self.db.recompute_work_order_status(self.work_order["id"])

    def _selected_work_order_item_id(self) -> int | None:
        row = self.items_table.currentRow()
        if row < 0:
            return None
        id_item = self.items_table.item(row, 0)
        if not id_item:
            return None
        return id_item.data(Qt.ItemDataRole.UserRole)

    def on_edit_qty(self):
        item_id = self._selected_work_order_item_id()
        if item_id is None:
            QMessageBox.warning(self, "Состав наряда", "Выберите позицию для изменения количества.")
            return
        cell = self.items_table.item(self.items_table.currentRow(), 4)
        if not cell:
            return
        try:
            current_qty = int(cell.text())
        except (ValueError, TypeError):
            current_qty = 1
        qty, ok = QInputDialog.getInt(self, "Количество", "Новое количество:", current_qty, 1, 1_000_000)
        if not ok:
            return
        try:
            self.db.update_work_order_item_qty(item_id, qty)
        except Exception as e:
            logger.warning("Update work order item qty failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось изменить количество:\n{e}")
            return
        self.reload_items()

    def on_remove_item(self):
        item_id = self._selected_work_order_item_id()
        if item_id is None:
            QMessageBox.warning(self, "Состав наряда", "Выберите позицию для удаления.")
            return
        reply = QMessageBox.question(
            self, "Удаление позиции",
            "Удалить выбранную позицию из наряда?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.delete_work_order_item(item_id)
        except Exception as e:
            logger.warning("Delete work order item failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось удалить позицию:\n{e}")
            return
        self.reload_items()


class WorkOrdersTab(QWidget):
    STATUSES = ["не реализован", "реализован частично", "реализован"]

    def __init__(self, db: DatabaseManager, parent=None):
        super().__init__(parent)
        self.db = db
        self._rows: list[dict] = []
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(200)
        self._search_timer.timeout.connect(self.reload)
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        top_row = QHBoxLayout()
        top_row.setSpacing(8)
        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("Номер наряда, подразделение, статус, описание\u2026")
        top_row.addWidget(_fluent_caption_label("Поиск:", self.search_edit))
        top_row.addWidget(self.search_edit, 1)
        self.search_edit.textChanged.connect(lambda _: self._search_timer.start())
        layout.addLayout(top_row)

        self.table = _create_fluent_table(self, 5)
        self.table.setHorizontalHeaderLabels(["ID", "Наряд", "Подразделение", "Статус", "Создан"])
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        hh.setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        hh.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSortingEnabled(True)
        layout.addWidget(self.table, 1)

        btn_row = QHBoxLayout()
        self.add_btn = PushButton("Добавить наряд")
        self.edit_btn = PushButton("Редактировать")
        self.items_btn = PushButton("Состав наряда")
        self.delete_btn = PushButton("Удалить")
        self.delete_btn.setObjectName("DangerBtn")
        btn_row.addWidget(self.add_btn)
        btn_row.addWidget(self.edit_btn)
        btn_row.addWidget(self.items_btn)
        btn_row.addWidget(self.delete_btn)
        btn_row.addStretch()
        layout.addLayout(btn_row)

        self.add_btn.clicked.connect(self.on_add)
        self.edit_btn.clicked.connect(self.on_edit)
        self.items_btn.clicked.connect(self.on_items)
        self.delete_btn.clicked.connect(self.on_delete)
        self.table.cellDoubleClicked.connect(lambda *_: self.on_items())

    def reload(self):
        self._rows = [dict(r) for r in self.db.get_work_orders(self.search_edit.text())]
        self.table.setSortingEnabled(False)
        self.table.setRowCount(0)
        for i, row in enumerate(self._rows):
            self.table.insertRow(i)
            id_item = QTableWidgetItem(str(row["id"]))
            id_item.setData(Qt.ItemDataRole.UserRole, row["id"])
            self.table.setItem(i, 0, id_item)
            self.table.setItem(i, 1, QTableWidgetItem(row["order_no"] or ""))
            self.table.setItem(i, 2, QTableWidgetItem(row["unit_name"] or "—"))
            pct = self.db.get_work_order_fulfillment_pct(row["id"])
            status_text = f"{row['status'] or ''} · {pct}%"
            status_item = QTableWidgetItem(status_text)
            if row["status"] == "реализован":
                status_item.setForeground(_theme_color("success"))
            elif row["status"] == "реализован частично":
                status_item.setForeground(_theme_color("warning"))
            else:
                status_item.setForeground(_theme_color("danger"))
            self.table.setItem(i, 3, status_item)
            self.table.setItem(i, 4, QTableWidgetItem(row["created_at"] or ""))
        self.table.setSortingEnabled(True)

    def _selected_work_order(self) -> dict | None:
        row = self.table.currentRow()
        if row < 0:
            return None
        id_item = self.table.item(row, 0)
        if not id_item:
            return None
        work_order_id = id_item.data(Qt.ItemDataRole.UserRole)
        return next((r for r in self._rows if r["id"] == work_order_id), None)

    def on_add(self):
        dlg = WorkOrderDialog(self.db, self)
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return
        order_no, unit_id, description = dlg.get_data()
        try:
            self.db.add_work_order(order_no, unit_id, description, "не реализован")
        except Exception as e:
            logger.warning("Add work order failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось создать наряд:\n{e}")
            return
        self.reload()

    def on_edit(self):
        row = self._selected_work_order()
        if not row:
            QMessageBox.warning(self, "Наряды", "Выберите наряд для редактирования.")
            return
        dlg = WorkOrderDialog(self.db, self, work_order=row)
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return
        order_no, unit_id, description = dlg.get_data()
        try:
            self.db.update_work_order(row["id"], order_no, unit_id, description, row["status"] or "не реализован")
        except Exception as e:
            logger.warning("Update work order failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось обновить наряд:\n{e}")
            return
        self.reload()

    def on_items(self):
        row = self._selected_work_order()
        if not row:
            QMessageBox.warning(self, "Наряды", "Выберите наряд.")
            return
        dlg = WorkOrderItemsDialog(self.db, row, self)
        dlg.exec()
        self.reload()

    def on_delete(self):
        row = self._selected_work_order()
        if not row:
            QMessageBox.warning(self, "Наряды", "Выберите наряд для удаления.")
            return
        reply = QMessageBox.question(
            self,
            "Удаление наряда",
            f"Удалить наряд «{row['order_no']}»?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.delete_work_order(row["id"])
        except Exception as e:
            logger.warning("Delete work order failed: %s", e)
            QMessageBox.warning(self, "Ошибка", f"Не удалось удалить наряд:\n{e}")
            return
        self.reload()


class StockTab(QWidget):
    def __init__(self, db: DatabaseManager, on_total_changed=None, parent=None):
        super().__init__(parent)
        self.db = db
        self._on_total_changed = on_total_changed
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(200)
        self._search_timer.timeout.connect(self._apply_filter)
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        # Поиск по складу и экспорт
        search_layout = QHBoxLayout()
        search_layout.setSpacing(8)
        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("По наименованию и номенклатурному номеру\u2026")
        search_layout.addWidget(_fluent_caption_label("Поиск:", self.search_edit))
        search_layout.addWidget(self.search_edit, 1)
        search_layout.addStretch()
        self.export_stock_excel_btn = _make_export_btn(FluentIcon.SAVE_AS, "Экспорт в Excel")
        self.export_stock_pdf_btn = _make_export_btn(FluentIcon.PRINT, "Экспорт в PDF")
        search_layout.addWidget(self.export_stock_excel_btn)
        search_layout.addWidget(self.export_stock_pdf_btn)
        layout.addLayout(search_layout)

        self.tree = TreeWidget()
        self.tree.setColumnCount(5)
        self.tree.setHeaderLabels(
            ["Н/Н (базовый)", "Название", "Размер", "Остаток", "Ед. изм."]
        )
        header = self.tree.header()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(4, QHeaderView.ResizeMode.Fixed)
        header.setStretchLastSection(False)
        self.tree.setColumnWidth(0, 150)
        self.tree.setColumnWidth(2, 120)
        self.tree.setColumnWidth(3, 80)
        self.tree.setColumnWidth(4, 80)
        self.tree.setRootIsDecorated(False)
        self.tree.setIndentation(16)
        self.tree.setUniformRowHeights(True)
        self.tree.setExpandsOnDoubleClick(True)
        self.tree.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.tree.itemClicked.connect(self.on_item_clicked)
        self.tree.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.tree.customContextMenuRequested.connect(self._on_stock_tree_context_menu)

        self.tree.setSortingEnabled(True)
        self._stock_sort_column = 0
        self._stock_sort_order = Qt.SortOrder.AscendingOrder
        header.sectionClicked.connect(self._on_stock_header_clicked)

        self.search_edit.textChanged.connect(lambda _: self._search_timer.start())
        self.export_stock_excel_btn.clicked.connect(self.on_export_stock_excel)
        self.export_stock_pdf_btn.clicked.connect(self.on_export_stock_pdf)

        _style_fluent_tree_frame(self.tree)
        layout.addWidget(self.tree)

    def _on_stock_header_clicked(self, section: int) -> None:
        """Колонки «Размер» и «Остаток» не меняют режим сортировки; клик откатывается отложенно."""
        def _apply() -> None:
            header = self.tree.header()
            if section in (2, 3):
                _safe_sort_tree_widget(
                    self.tree,
                    self._stock_sort_column,
                    self._stock_sort_order,
                )
                return
            self._stock_sort_column = header.sortIndicatorSection()
            self._stock_sort_order = header.sortIndicatorOrder()

        QTimer.singleShot(0, _apply)

    def on_export_stock_excel(self):
        path, _ = QFileDialog.getSaveFileName(self, "Экспорт остатков", "", "Excel (*.xlsx)")
        if not path:
            return
        if not path.endswith(".xlsx"):
            path += ".xlsx"
        if _export_stock_excel(self.db, path):
            QMessageBox.information(self, "Экспорт", "Остатки экспортированы в Excel.")
        else:
            QMessageBox.warning(self, "Ошибка", "Не удалось экспортировать. Установите: pip install openpyxl")

    def on_export_stock_pdf(self):
        path, _ = QFileDialog.getSaveFileName(self, "Экспорт остатков", "", "PDF (*.pdf)")
        if not path:
            return
        if not path.endswith(".pdf"):
            path += ".pdf"
        if _export_stock_pdf(self.db, path):
            QMessageBox.information(self, "Экспорт", "Остатки экспортированы в PDF.")
        else:
            QMessageBox.warning(self, "Ошибка", "Не удалось экспортировать. Установите: pip install reportlab")

    def _make_item_node(self, parent, row):
        """Добавить узел изделия, дочерние размеры и (для серийных) S/N-записи."""
        details = self.db.get_item_stock_details(row["item_id"])
        is_serial = row["item_type"] == "serial"

        # Есть ли реальный размерный ряд (не только «Без размера»)
        has_sizes = len(details) > 1 or (len(details) == 1 and (details[0]["size_name"] or "").upper() not in ("UNI", "БЕЗ РАЗМЕРА"))

        top = _CodeSortTreeItem(parent) if parent is not None else _CodeSortTreeItem(self.tree)
        top.setText(0, row["base_code"])
        top.setText(1, row["item_name"])
        top.setText(2, "")
        top.setText(3, str(row["stock_value"]))
        top.setText(4, row["uom"])
        top.setData(0, Qt.ItemDataRole.UserRole, row["item_id"])
        top.setFlags(top.flags() & ~Qt.ItemFlag.ItemIsEditable)

        if is_serial:
            # Для серийных: уровень 2 — сразу все S/N без промежуточного уровня размеров
            serials = self.db.get_serials_for_item(row["item_id"])
            # Полный код в строке изделия — базовый, т.к. S/N могут быть разных размеров
            top.setText(0, row["base_code"])
            for sn_row in serials:
                sn_node = _CodeSortTreeItem(top)
                sn_node.setText(0, sn_row["full_code"])
                sn_disp = sn_row["factory_sn"]
                my_s = sn_row["manufacture_year"]
                if my_s is not None:
                    sn_disp = f"{sn_disp} · {int(my_s)} г."
                sn_node.setText(1, f"S/N: {sn_disp}")
                size = sn_row["size_name"]
                sn_node.setText(2, _size_display(size))
                sn_node.setText(3, "1")
                sn_node.setText(4, row["uom"])
                sn_node.setFlags(sn_node.flags() & ~Qt.ItemFlag.ItemIsEditable)
                sn_node.setChildIndicatorPolicy(
                    QTreeWidgetItem.ChildIndicatorPolicy.DontShowIndicator
                )
                for col in range(5):
                    sn_node.setForeground(col, _theme_color("muted_child"))
                sn_node.setData(
                    0,
                    Qt.ItemDataRole.UserRole,
                    {
                        "kind": _STOCK_SERIAL_TREE_ROLE_KIND,
                        "variant_id": int(sn_row["variant_id"]),
                        "factory_sn": str(sn_row["factory_sn"]),
                    },
                )
            if top.childCount() == 0:
                top.setChildIndicatorPolicy(
                    QTreeWidgetItem.ChildIndicatorPolicy.DontShowIndicator
                )
            top.setExpanded(False)

        elif has_sizes:
            # Мат. средства с размерным рядом
            for d in details:
                if d["stock_value"] == 0:
                    continue
                child = _CodeSortTreeItem(top)
                child.setText(0, d["full_code"])
                child.setText(1, "")
                child.setText(2, _size_display(d["size_name"]))
                child.setText(3, str(d["stock_value"]))
                child.setText(4, d["uom"])
                child.setFlags(child.flags() & ~Qt.ItemFlag.ItemIsEditable)
                child.setChildIndicatorPolicy(
                    QTreeWidgetItem.ChildIndicatorPolicy.DontShowIndicator
                )
                for col in range(5):
                    child.setForeground(col, _theme_color("muted_child"))
            top.setExpanded(False)

        else:
            # Мат. средства без размерного ряда (Без размера)
            top.setText(0, details[0]["full_code"] if details else row["base_code"])
            top.setChildIndicatorPolicy(
                QTreeWidgetItem.ChildIndicatorPolicy.DontShowIndicator
            )

    def reload(self):
        self.tree.clear()
        base_rows = self.db.get_stock_view()
        self._total_stock = sum(int(r["stock_value"] or 0) for r in base_rows)
        for row in base_rows:
            self._make_item_node(None, row)
        if callable(self._on_total_changed):
            self._on_total_changed(self._total_stock)

    def _apply_filter(self):
        """Показать/скрыть узлы дерева по тексту поиска без пересборки."""
        text = self.search_edit.text().strip().lower()
        root = self.tree.invisibleRootItem()
        for i in range(root.childCount()):
            top = root.child(i)
            visible = self._item_matches(top, text)
            top.setHidden(not visible)

    def _item_matches(self, item: QTreeWidgetItem, text: str) -> bool:
        """Проверить, соответствует ли узел (или его дети) строке поиска."""
        if not text:
            return True
        cols = [item.text(c) for c in range(item.columnCount())]
        if any(text in v.lower() for v in cols):
            return True
        for i in range(item.childCount()):
            child_cols = [item.child(i).text(c) for c in range(item.columnCount())]
            if any(text in v.lower() for v in child_cols):
                return True
        return False

    def on_item_clicked(self, item: QTreeWidgetItem, column: int):
        # Имитация "аккордеона": клик по строке базовой номенклатуры разворачивает/сворачивает размеры
        if item.childCount() > 0:
            item.setExpanded(not item.isExpanded())

    def _stock_serial_payload_from_item(self, item: QTreeWidgetItem | None) -> dict | None:
        """Данные строки S/N на складе или None."""
        if item is None:
            return None
        raw = item.data(0, Qt.ItemDataRole.UserRole)
        if not isinstance(raw, dict) or raw.get("kind") != _STOCK_SERIAL_TREE_ROLE_KIND:
            return None
        return raw

    def _on_stock_tree_context_menu(self, pos) -> None:
        item = self.tree.itemAt(pos)
        payload = self._stock_serial_payload_from_item(item)
        if payload is None:
            return
        menu = QMenu(self)
        act = menu.addAction("Год выпуска…")
        chosen = menu.exec(self.tree.mapToGlobal(pos))
        if chosen != act:
            return
        self.tree.setCurrentItem(item)
        self._open_stock_serial_year_dialog(
            payload["variant_id"], payload["factory_sn"], item
        )

    def _refresh_sn_node_year_label(
        self, tree_item: QTreeWidgetItem, factory_sn: str, year: int | None
    ) -> None:
        sn_disp = factory_sn
        if year is not None:
            sn_disp = f"{factory_sn} · {int(year)} г."
        tree_item.setText(1, f"S/N: {sn_disp}")

    def _open_stock_serial_year_dialog(
        self, variant_id: int, factory_sn: str, tree_item: QTreeWidgetItem
    ) -> None:
        dlg = QDialog(self)
        dlg.setWindowTitle("Год выпуска")
        dlg.setMinimumWidth(420)
        root = QVBoxLayout(dlg)
        root.setSpacing(12)
        root.addWidget(QLabel(f"S/N: {factory_sn}"))
        hint = QLabel(
            "Введите четыре цифры года (например, 2024). Пустое поле — сбросить год выпуска."
        )
        hint.setWordWrap(True)
        hint.setObjectName("JournalHint")
        root.addWidget(hint)
        edit = LineEdit()
        _configure_manufacture_year_line_edit(edit)
        edit.setFixedWidth(88)
        cur = self.db.get_serial_manufacture_year(variant_id, factory_sn)
        if cur is not None:
            edit.setText(str(cur))
        root.addWidget(edit)

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        cancel_btn = PushButton("Отмена")
        save_btn = PrimaryPushButton("Сохранить")
        save_btn.setDefault(True)
        cancel_btn.clicked.connect(dlg.reject)
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(save_btn)
        root.addLayout(btn_row)

        def on_save() -> None:
            yr, err = _optional_manufacture_year_from_line_edit(edit)
            if err:
                QMessageBox.warning(dlg, "Ошибка", err)
                return
            if not self.db.update_serial_manufacture_year(variant_id, factory_sn, yr):
                QMessageBox.warning(
                    dlg,
                    "Ошибка",
                    "Не удалось обновить запись (возможно, S/N уже не на складе).",
                )
                return
            self._refresh_sn_node_year_label(tree_item, factory_sn, yr)
            dlg.accept()

        save_btn.clicked.connect(on_save)
        edit.returnPressed.connect(on_save)
        dlg.exec()


class UnitsTab(QWidget):
    def __init__(self, db: DatabaseManager, units_changed_callback=None, parent=None):
        super().__init__(parent)
        self.db = db
        self.units_changed_callback = units_changed_callback
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        self.list_widget = ListWidget()
        self._units_list_frame = QFrame()
        self._units_list_frame.setObjectName("UnitsListFrame")
        self._units_list_frame.setFrameShape(QFrame.Shape.NoFrame)
        _uf = QVBoxLayout(self._units_list_frame)
        _uf.setContentsMargins(0, 0, 0, 0)
        _uf.setSpacing(0)
        _uf.addWidget(self.list_widget)
        layout.addWidget(_fluent_caption_label("Подразделения:", self.list_widget))
        layout.addWidget(self._units_list_frame, 1)

        btn_layout = QHBoxLayout()
        self.add_btn = PushButton("Добавить подразделение")
        self.delete_btn = PushButton("Удалить выбранное")
        self.delete_btn.setObjectName("DangerBtn")
        btn_layout.addWidget(self.add_btn)
        btn_layout.addWidget(self.delete_btn)
        layout.addLayout(btn_layout)

        self.add_btn.clicked.connect(self.on_add)
        self.delete_btn.clicked.connect(self.on_delete)

    def reload(self):
        self.list_widget.clear()
        self._units = self.db.get_units()
        for u in self._units:
            text = u["name"]
            item = QListWidgetItem(text)
            item.setData(Qt.ItemDataRole.UserRole, u["id"])
            self.list_widget.addItem(item)

    def on_add(self):
        name, ok = QInputDialog.getText(self, "Новое подразделение", "Наименование:")
        if not ok:
            return
        name = name.strip()
        if not name:
            QMessageBox.warning(self, "Ошибка", "Наименование не может быть пустым.")
            return
        try:
            self.db.add_unit(name)
        except sqlite3.IntegrityError as e:
            logger.warning("Add unit duplicate: %s", e)
            QMessageBox.warning(self, "Ошибка", "Подразделение с таким именем уже существует.")
            return
        self.reload()
        if self.units_changed_callback:
            self.units_changed_callback()

    def on_delete(self):
        item = self.list_widget.currentItem()
        if not item:
            QMessageBox.warning(self, "Ошибка", "Выберите подразделение для удаления.")
            return
        unit_id = item.data(Qt.ItemDataRole.UserRole)
        name = item.text()
        if name == PROTECTED_UNIT_NAME:
            QMessageBox.information(
                self,
                "Подразделения",
                f"«{PROTECTED_UNIT_NAME}» — системное подразделение, его нельзя удалить.",
            )
            return
        reply = QMessageBox.question(
            self,
            "Подтверждение",
            f"Удалить подразделение '{name}'?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        try:
            self.db.delete_unit(unit_id)
        except sqlite3.IntegrityError as e:
            logger.warning("Delete unit in use: %s", e)
            QMessageBox.warning(
                self,
                "Ошибка",
                "Невозможно удалить подразделение, так как оно уже используется в операциях.",
            )
            return
        self.reload()
        if self.units_changed_callback:
            self.units_changed_callback()


THEME_SETTINGS_KEY = "theme"  # "light" | "dark"
NOMENCLATURE_CATEGORY_SETTINGS_KEY = "nomenclature_category"


class _FluentPage(QWidget):
    """Страница в стиле Fluent: хлебные крошки, заголовок, контент."""

    def __init__(self, route_key: str, content: QWidget, parent=None):
        super().__init__(parent)
        self.setObjectName(route_key)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(24, 16, 24, 16)
        lay.setSpacing(8)
        self.page_breadcrumb = SubtitleLabel("")
        self.page_title = TitleLabel("")
        lay.addWidget(self.page_breadcrumb)
        lay.addWidget(self.page_title)
        lay.addWidget(content, 1)
        self.content = content


class PersonDialog(QDialog):
    """Карточка человека: звание, ФИО, норма снабжения, приказы, антропометрия."""

    def __init__(self, db: "DatabaseManager", parent=None, edit_person_id: int | None = None):
        super().__init__(parent)
        self.db = db
        self.edit_person_id = edit_person_id
        self.setWindowTitle("Редактировать" if edit_person_id else "Добавить в личный состав")
        self.resize(430, 0)
        self._build_ui()
        if edit_person_id:
            row = self.db.get_person(edit_person_id)
            if row:
                self.rank_edit.setText(row["rank"] or "")
                self.last_edit.setText(row["last_name"] or "")
                self.first_edit.setText(row["first_name"] or "")
                self.patr_edit.setText(row["patronymic"] or "")
                self.subdiv_edit.setText(row["subdivision"] or "")
                norm = normalize_supply_norm(row["supply_norm"])
                idx = SUPPLY_NORMS.index(norm)
                self.norm_combo.setCurrentIndex(idx)
                self.enroll_edit.setText(row["order_enroll"] or "")
                self.exclude_edit.setText(row["order_exclude"] or "")
                self.cert_edit.setText(row["certificate"] or "")
                self.height_edit.setText("" if row["height"] is None else str(int(row["height"])))
                self.neck_edit.setText("" if row["neck"] is None else str(row["neck"]))
                self.chest_edit.setText("" if row["chest"] is None else str(row["chest"]))
                self.headwear_edit.setText(row["headwear"] or "")
                self.footwear_edit.setText(row["footwear"] or "")
                self.clothing_edit.setText(row["clothing_size"] or "")

    def _build_ui(self):
        layout = QVBoxLayout(self)
        form = QFormLayout()

        self.rank_edit = LineEdit()
        self.rank_edit.setPlaceholderText("например, ст. лейтенант")
        self.last_edit = LineEdit()
        self.first_edit = LineEdit()
        self.patr_edit = LineEdit()
        self.subdiv_edit = LineEdit()
        self.subdiv_edit.setPlaceholderText("например, 2 АЭ")

        self.norm_combo = ComboBox()
        for n in SUPPLY_NORMS:
            self.norm_combo.addItem(SUPPLY_NORM_TITLES.get(n, n))

        self.enroll_edit = LineEdit()
        self.enroll_edit.setPlaceholderText("номер и дата, напр. 52 от 12.02.24")
        self.exclude_edit = LineEdit()
        self.exclude_edit.setPlaceholderText("номер и дата (если исключён)")
        self.cert_edit = LineEdit()
        self.cert_edit.setPlaceholderText("номер и дата справки")

        self.height_edit = LineEdit()
        self.height_edit.setPlaceholderText("см")
        self.neck_edit = LineEdit()
        self.chest_edit = LineEdit()
        self.headwear_edit = LineEdit()
        self.footwear_edit = LineEdit()
        self.clothing_edit = LineEdit()
        self.clothing_edit.setPlaceholderText("например, 46/4")

        form.addRow(_fluent_caption_label("Воинское звание:*", self.rank_edit), self.rank_edit)
        form.addRow(_fluent_caption_label("Фамилия:*", self.last_edit), self.last_edit)
        form.addRow(_fluent_caption_label("Имя:*", self.first_edit), self.first_edit)
        form.addRow(_fluent_caption_label("Отчество:*", self.patr_edit), self.patr_edit)
        form.addRow(_fluent_caption_label("Подразделение:*", self.subdiv_edit), self.subdiv_edit)
        form.addRow(_fluent_caption_label("Норма снабжения:*", self.norm_combo), self.norm_combo)
        form.addRow(_fluent_caption_label("Приказ о зачислении:*", self.enroll_edit), self.enroll_edit)
        form.addRow(_fluent_caption_label("Приказ об исключении:", self.exclude_edit), self.exclude_edit)
        form.addRow(_fluent_caption_label("Справка:", self.cert_edit), self.cert_edit)
        form.addRow(_fluent_caption_label("Рост:", self.height_edit), self.height_edit)
        form.addRow(_fluent_caption_label("Окружность шеи:", self.neck_edit), self.neck_edit)
        form.addRow(_fluent_caption_label("Окружность груди:", self.chest_edit), self.chest_edit)
        form.addRow(_fluent_caption_label("Головной убор:", self.headwear_edit), self.headwear_edit)
        form.addRow(_fluent_caption_label("Обувь:", self.footwear_edit), self.footwear_edit)
        form.addRow(_fluent_caption_label("Размер одежды:", self.clothing_edit), self.clothing_edit)
        layout.addLayout(form)

        btn_layout = QHBoxLayout()
        btn_layout.addStretch()
        self.cancel_btn = PushButton("Отмена")
        self.ok_btn = PrimaryPushButton("Сохранить")
        self.ok_btn.setDefault(True)
        btn_layout.addWidget(self.cancel_btn)
        btn_layout.addWidget(self.ok_btn)
        layout.addLayout(btn_layout)

        self.ok_btn.clicked.connect(self._on_accept)
        self.cancel_btn.clicked.connect(self.reject)

    @staticmethod
    def _parse_num(text: str):
        s = (text or "").strip().replace(",", ".")
        if not s:
            return None
        try:
            f = float(s)
            return int(f) if f.is_integer() else f
        except ValueError:
            return None

    def _on_accept(self):
        required = (
            (self.rank_edit, "Воинское звание"),
            (self.last_edit, "Фамилия"),
            (self.first_edit, "Имя"),
            (self.patr_edit, "Отчество"),
            (self.subdiv_edit, "Подразделение"),
            (self.enroll_edit, "Приказ о зачислении"),
        )
        missing = [title for edit, title in required if not edit.text().strip()]
        if missing:
            QMessageBox.warning(
                self, "Обязательные поля",
                "Не заполнены обязательные поля:\n" + "\n".join(f"• {t}" for t in missing),
            )
            return
        self.accept()

    def get_data(self) -> dict:
        return {
            "rank": self.rank_edit.text().strip(),
            "last_name": self.last_edit.text().strip(),
            "first_name": self.first_edit.text().strip(),
            "patronymic": self.patr_edit.text().strip(),
            "subdivision": self.subdiv_edit.text().strip(),
            "supply_norm": SUPPLY_NORMS[self.norm_combo.currentIndex()],
            "order_enroll": self.enroll_edit.text().strip(),
            "order_exclude": self.exclude_edit.text().strip(),
            "certificate": self.cert_edit.text().strip(),
            "height": self._parse_num(self.height_edit.text()),
            "neck": self._parse_num(self.neck_edit.text()),
            "chest": self._parse_num(self.chest_edit.text()),
            "headwear": self.headwear_edit.text().strip(),
            "footwear": self.footwear_edit.text().strip(),
            "clothing_size": self.clothing_edit.text().strip(),
        }


class PersonOperationDialog(QDialog):
    """Выдача человеку (списание со склада) или сдача (возврат на склад по 2-й категории)."""

    def __init__(self, db: "DatabaseManager", person, mode: str, parent=None):
        super().__init__(parent)
        self.db = db
        self.person = person
        self.mode = mode  # "ISSUE" | "RETURN"
        fio = " ".join(x for x in (person["last_name"], person["first_name"], person["patronymic"]) if x)
        self.setWindowTitle(("Выдача имущества — " if mode == "ISSUE" else "Сдача имущества — ") + fio)
        self.resize(720, 480)
        self._build_ui()
        self._reload_rows()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        form = QFormLayout()

        if self.mode == "ISSUE":
            self.search_edit = LineEdit()
            self.search_edit.setPlaceholderText("Название или Н/Н…")
            self.search_edit.textChanged.connect(lambda _: self._reload_rows())
            layout.addWidget(self.search_edit)

        self.table = _create_fluent_table(self, 5)
        if self.mode == "ISSUE":
            self.table.setHorizontalHeaderLabels(["Код", "Название", "Размер", "Тип", "Наличие"])
        else:
            self.table.setHorizontalHeaderLabels(["Код", "Название", "Размер", "S/N", "Числится"])
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        for c in range(2, 5):
            hh.setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.itemSelectionChanged.connect(self._on_selection_changed)
        layout.addWidget(self.table, 1)

        self.qty_spin = SpinBox()
        self.qty_spin.setRange(1, 9999)
        form.addRow(_fluent_caption_label("Количество:", self.qty_spin), self.qty_spin)

        self.sn_combo = ComboBox()
        self.sn_label = _fluent_caption_label("Заводской номер:", self.sn_combo)
        form.addRow(self.sn_label, self.sn_combo)

        self.doc_edit = LineEdit()
        self.doc_edit.setText("Выдача ЛС" if self.mode == "ISSUE" else "Сдача ЛС (2 кат.)")
        form.addRow(_fluent_caption_label("Документ:", self.doc_edit), self.doc_edit)
        layout.addLayout(form)

        btn_layout = QHBoxLayout()
        btn_layout.addStretch()
        self.cancel_btn = PushButton("Отмена")
        self.ok_btn = PrimaryPushButton("Выдать" if self.mode == "ISSUE" else "Принять сдачу")
        self.ok_btn.setDefault(True)
        btn_layout.addWidget(self.cancel_btn)
        btn_layout.addWidget(self.ok_btn)
        layout.addLayout(btn_layout)
        self.ok_btn.clicked.connect(self._on_accept)
        self.cancel_btn.clicked.connect(self.reject)

    def _reload_rows(self):
        self.table.setRowCount(0)
        self._rows: list[dict] = []
        if self.mode == "ISSUE":
            text = self.search_edit.text() if hasattr(self, "search_edit") else ""
            for r in self.db.search_variants(text, only_in_stock=True):
                self._rows.append(dict(r))
        else:
            for h in self.db.get_person_holdings(int(self.person["id"])):
                self._rows.append(dict(h))
        for i, r in enumerate(self._rows):
            self.table.insertRow(i)
            self.table.setItem(i, 0, _CodeSortTableItem(r["full_code"] or ""))
            self.table.setItem(i, 1, QTableWidgetItem(r["item_name"] or ""))
            self.table.setItem(i, 2, QTableWidgetItem(_size_display(r["size_name"])))
            if self.mode == "ISSUE":
                self.table.setItem(i, 3, QTableWidgetItem("Серийный" if r["item_type"] == "serial" else "Колич."))
                self.table.setItem(i, 4, QTableWidgetItem(str(r["stock_value"] or 0)))
            else:
                self.table.setItem(i, 3, QTableWidgetItem(r.get("factory_sn") or "—"))
                self.table.setItem(i, 4, QTableWidgetItem(str(r["balance"])))
        if self._rows:
            self.table.selectRow(0)

    def _selected_row(self) -> dict | None:
        row = self.table.currentRow()
        if row < 0 or row >= len(self._rows):
            return None
        return self._rows[row]

    def _on_selection_changed(self):
        r = self._selected_row()
        is_serial = bool(r and r.get("item_type") == "serial")
        self.sn_label.setVisible(is_serial)
        self.sn_combo.setVisible(is_serial)
        self.qty_spin.setVisible(not is_serial)
        if is_serial:
            self.sn_combo.clear()
            vid = int(r["variant_id"])
            if self.mode == "ISSUE":
                for s in self.db.get_serials_for_variant(vid):
                    self.sn_combo.addItem(s["factory_sn"])
            else:
                self.sn_combo.addItem(r.get("factory_sn") or "")
        elif r:
            limit = int(r.get("stock_value") or 0) if self.mode == "ISSUE" else int(r.get("balance") or 0)
            self.qty_spin.setMaximum(max(1, limit))

    def _on_accept(self):
        r = self._selected_row()
        if not r:
            QMessageBox.warning(self, "Ошибка", "Выберите позицию.")
            return
        doc = self.doc_edit.text().strip() or ("Выдача ЛС" if self.mode == "ISSUE" else "Сдача ЛС (2 кат.)")
        vid = int(r["variant_id"])
        person_id = int(self.person["id"])
        subdiv = (self.person["subdivision"] or "").strip()
        unit_id = self.db.get_or_create_unit(subdiv) if subdiv else None
        try:
            if r["item_type"] == "serial":
                sn = self.sn_combo.currentText().strip()
                if not sn:
                    QMessageBox.warning(self, "Ошибка", "Нет доступного заводского номера.")
                    return
                pos = {"variant_id": vid, "item_type": "serial", "sn": sn}
                if self.mode == "RETURN":
                    pos["manufacture_year"] = self.db.get_last_serial_year(vid, sn)
                basket = [pos]
            else:
                basket = [{"variant_id": vid, "item_type": "qty", "qty": int(self.qty_spin.value())}]
            if self.mode == "ISSUE":
                self.db.issue_to_person(person_id, basket, doc, unit_id)
            else:
                self.db.return_from_person(person_id, basket, doc, unit_id)
        except (ValueError, sqlite3.IntegrityError) as e:
            QMessageBox.warning(self, "Ошибка", str(e))
            return
        except Exception as e:
            logger.exception("Person operation failed: %s", e)
            QMessageBox.critical(self, "Ошибка", f"Операция не проведена:\n{e}")
            return
        self.accept()


class PersonCardDialog(QDialog):
    """Карточка учёта: шапка, имущество на руках и история выдачи/сдачи."""

    def __init__(self, db: "DatabaseManager", person, parent=None):
        super().__init__(parent)
        self.db = db
        self.person = person
        fio = " ".join(x for x in (person["last_name"], person["first_name"], person["patronymic"]) if x)
        self.setWindowTitle("Карточка учёта — " + fio)
        self.resize(820, 560)
        self._build_ui()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        p = self.person
        fio = " ".join(x for x in (p["rank"], p["last_name"], p["first_name"], p["patronymic"]) if x)
        unit_no = self.db.get_setting("unit_number", "")
        norm = SUPPLY_NORM_TITLES.get(p["supply_norm"], p["supply_norm"] or "")
        header_lines = [
            f"Войсковая часть {unit_no}" if unit_no else "",
            f"{fio}   ·   подразделение: {p['subdivision'] or '—'}   ·   норма снабжения: {norm}",
            f"Приказ о зачислении: {p['order_enroll'] or '—'}   ·   приказ об исключении: {p['order_exclude'] or '—'}",
        ]
        for line in header_lines:
            if line:
                lbl = QLabel(line)
                lbl.setObjectName("JournalHint")
                layout.addWidget(lbl)

        layout.addWidget(_fluent_caption_label("На руках:", self))
        self.holdings_table = _create_fluent_table(self, 5)
        self.holdings_table.setHorizontalHeaderLabels(["Код", "Название", "Размер", "S/N", "Кол-во"])
        self._fill_holdings()
        layout.addWidget(self.holdings_table, 1)

        layout.addWidget(_fluent_caption_label("История выдачи / сдачи:", self))
        self.history_table = _create_fluent_table(self, 6)
        self.history_table.setHorizontalHeaderLabels(["Дата", "Операция", "Название", "Размер", "Кол-во / S/N", "Документ"])
        self._fill_history()
        layout.addWidget(self.history_table, 2)

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        close_btn = PushButton("Закрыть")
        close_btn.setFixedWidth(120)
        close_btn.clicked.connect(self.accept)
        btn_row.addWidget(close_btn)
        layout.addLayout(btn_row)

    def _style_table(self, table, stretch_col: int):
        hh = table.horizontalHeader()
        hh.setSectionResizeMode(stretch_col, QHeaderView.ResizeMode.Stretch)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)

    def _fill_holdings(self):
        t = self.holdings_table
        self._style_table(t, 1)
        for i, h in enumerate(self.db.get_person_holdings(int(self.person["id"]))):
            t.insertRow(i)
            t.setItem(i, 0, _CodeSortTableItem(h["full_code"] or ""))
            t.setItem(i, 1, QTableWidgetItem(h["item_name"] or ""))
            t.setItem(i, 2, QTableWidgetItem(_size_display(h["size_name"])))
            t.setItem(i, 3, QTableWidgetItem(h["factory_sn"] or "—"))
            t.setItem(i, 4, QTableWidgetItem(f'{h["balance"]} {h["uom"] or ""}'))

    def _fill_history(self):
        t = self.history_table
        self._style_table(t, 2)
        for i, r in enumerate(self.db.get_person_card(int(self.person["id"]))):
            t.insertRow(i)
            date_txt = (r["issue_date"] or "")[:10]
            t.setItem(i, 0, QTableWidgetItem(date_txt))
            op_item = QTableWidgetItem("Выдача" if r["op_type"] == "ISSUE" else "Сдача")
            if r["op_type"] != "ISSUE":
                op_item.setForeground(_theme_color("warning"))
            t.setItem(i, 1, op_item)
            t.setItem(i, 2, QTableWidgetItem(r["item_name"] or ""))
            t.setItem(i, 3, QTableWidgetItem(_size_display(r["size_name"])))
            t.setItem(i, 4, QTableWidgetItem(r["factory_sn"] or f'{r["qty"]} {r["uom"] or ""}'))
            t.setItem(i, 5, QTableWidgetItem(r["doc_name"] or ""))


class PersonSelectDialog(QDialog):
    """Множественный выбор людей для экспорта карточек."""

    def __init__(self, db: "DatabaseManager", parent=None):
        super().__init__(parent)
        self.db = db
        self.setWindowTitle("Выберите карточки для экспорта")
        self.resize(460, 480)
        layout = QVBoxLayout(self)

        self.list_widget = ListWidget()
        for p in self.db.get_personnel():
            fio = " ".join(x for x in (p["last_name"], p["first_name"], p["patronymic"]) if x)
            text = f"{p['rank']} {fio}".strip()
            if p["status"] == "excluded":
                text += "  (исключён)"
            item = QListWidgetItem(text)
            item.setData(Qt.ItemDataRole.UserRole, p["id"])
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            item.setCheckState(Qt.CheckState.Unchecked)
            self.list_widget.addItem(item)
        layout.addWidget(self.list_widget, 1)

        sel_row = QHBoxLayout()
        all_btn = PushButton("Выбрать все")
        none_btn = PushButton("Снять выбор")
        sel_row.addWidget(all_btn)
        sel_row.addWidget(none_btn)
        sel_row.addStretch()
        layout.addLayout(sel_row)
        all_btn.clicked.connect(lambda: self._set_all(Qt.CheckState.Checked))
        none_btn.clicked.connect(lambda: self._set_all(Qt.CheckState.Unchecked))

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        cancel_btn = PushButton("Отмена")
        ok_btn = PrimaryPushButton("Экспорт")
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(ok_btn)
        layout.addLayout(btn_row)
        ok_btn.clicked.connect(self._on_accept)
        cancel_btn.clicked.connect(self.reject)

    def _set_all(self, state: Qt.CheckState):
        for i in range(self.list_widget.count()):
            self.list_widget.item(i).setCheckState(state)

    def _on_accept(self):
        if not self.selected_ids():
            QMessageBox.warning(self, "Экспорт", "Выберите хотя бы одну карточку.")
            return
        self.accept()

    def selected_ids(self) -> list[int]:
        ids = []
        for i in range(self.list_widget.count()):
            it = self.list_widget.item(i)
            if it.checkState() == Qt.CheckState.Checked:
                ids.append(int(it.data(Qt.ItemDataRole.UserRole)))
        return ids


class NormEditDialog(QDialog):
    """Добавление/изменение нормы снабжения: изделие, количество, срок носки."""

    def __init__(self, db: "DatabaseManager", parent=None, edit_norm: dict | None = None):
        super().__init__(parent)
        self.db = db
        self.edit_norm = edit_norm
        self.setWindowTitle("Изменить норму" if edit_norm else "Добавить норму")
        self.resize(560, 420)
        self._build_ui()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        if self.edit_norm:
            lbl = QLabel(
                f"{self.edit_norm['item_name']}  ({self.edit_norm['base_code']})"
            )
            lbl.setObjectName("JournalHint")
            layout.addWidget(lbl)
            self._picked_item_id = int(self.edit_norm["item_id"])
        else:
            self.search_edit = LineEdit()
            self.search_edit.setPlaceholderText("Поиск изделия по названию или Н/Н…")
            self.search_edit.textChanged.connect(lambda _: self._reload_items())
            layout.addWidget(self.search_edit)
            self.items_list = ListWidget()
            self.items_list.itemSelectionChanged.connect(self._on_item_picked)
            layout.addWidget(self.items_list, 1)
            self._picked_item_id: int | None = None
            self._reload_items()

        form = QFormLayout()
        self.qty_spin = SpinBox()
        self.qty_spin.setRange(1, 999)
        if self.edit_norm:
            self.qty_spin.setValue(int(self.edit_norm["quantity"] or 1))
        form.addRow(_fluent_caption_label("Количество по норме:", self.qty_spin), self.qty_spin)

        self.wear_edit = LineEdit()
        self.wear_edit.setPlaceholderText("лет, например 5 или 2.5 (можно пусто)")
        if self.edit_norm and self.edit_norm["wear_years"] is not None:
            self.wear_edit.setText(str(self.edit_norm["wear_years"]))
        form.addRow(_fluent_caption_label("Срок носки:", self.wear_edit), self.wear_edit)
        layout.addLayout(form)

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        cancel_btn = PushButton("Отмена")
        ok_btn = PrimaryPushButton("Сохранить")
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(ok_btn)
        layout.addLayout(btn_row)
        ok_btn.clicked.connect(self._on_accept)
        cancel_btn.clicked.connect(self.reject)

    def _reload_items(self):
        self.items_list.clear()
        for it in self.db.get_items_list(self.search_edit.text()):
            w = QListWidgetItem(f"{it['name']}  ·  {it['base_code']}")
            w.setData(Qt.ItemDataRole.UserRole, it["id"])
            self.items_list.addItem(w)

    def _on_item_picked(self):
        item = self.items_list.currentItem()
        if item is not None:
            self._picked_item_id = int(item.data(Qt.ItemDataRole.UserRole))

    def _on_accept(self):
        if self._picked_item_id is None:
            QMessageBox.warning(self, "Норма", "Выберите изделие из списка.")
            return
        wear_txt = self.wear_edit.text().strip().replace(",", ".")
        if wear_txt:
            try:
                float(wear_txt)
            except ValueError:
                QMessageBox.warning(self, "Норма", "Срок носки должен быть числом (лет).")
                return
        self.accept()

    def get_data(self):
        wear_txt = self.wear_edit.text().strip().replace(",", ".")
        return (
            self._picked_item_id,
            int(self.qty_spin.value()),
            float(wear_txt) if wear_txt else None,
        )


class NormsTab(QWidget):
    """Редактор норм снабжения: 44 (лётный состав) / 45 (ИТС) по климатическим поясам."""

    def __init__(self, db: DatabaseManager, parent=None):
        super().__init__(parent)
        self.db = db
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        top = QHBoxLayout()
        self.norm_combo = ComboBox()
        for n in SUPPLY_NORMS:
            self.norm_combo.addItem(SUPPLY_NORM_TITLES.get(n, n))
        self.climate_combo = ComboBox()
        for c in CLIMATES:
            self.climate_combo.addItem(c)
        cur_climate = normalize_climate(self.db.get_setting("unit_climate", "холодный"))
        self.climate_combo.setCurrentIndex(CLIMATES.index(cur_climate))
        top.addWidget(_fluent_caption_label("Норма:", self.norm_combo))
        top.addWidget(self.norm_combo)
        top.addSpacing(16)
        top.addWidget(_fluent_caption_label("Климатический пояс:", self.climate_combo))
        top.addWidget(self.climate_combo)
        top.addStretch()
        layout.addLayout(top)

        self.table = _create_fluent_table(self, 4)
        self.table.setHorizontalHeaderLabels(["Наименование", "Н/Н (базовый)", "Кол-во", "Срок носки, л"])
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        for c in range(1, 4):
            hh.setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        layout.addWidget(self.table, 1)

        btn_row = QHBoxLayout()
        self.add_btn = PushButton("Добавить")
        self.edit_btn = PushButton("Изменить")
        self.delete_btn = PushButton("Удалить")
        self.delete_btn.setObjectName("DangerBtn")
        self.import_btn = _make_export_btn(FluentIcon.FOLDER, "Импорт из сводной Excel")
        btn_row.addWidget(self.add_btn)
        btn_row.addWidget(self.edit_btn)
        btn_row.addWidget(self.delete_btn)
        btn_row.addWidget(self.import_btn)
        btn_row.addStretch()
        layout.addLayout(btn_row)

        self.add_btn.clicked.connect(self.on_add)
        self.edit_btn.clicked.connect(self.on_edit)
        self.delete_btn.clicked.connect(self.on_delete)
        self.import_btn.clicked.connect(self.on_import)
        self.norm_combo.currentIndexChanged.connect(lambda _: self.reload())
        self.climate_combo.currentIndexChanged.connect(lambda _: self.reload())

    def _norm(self) -> str:
        return SUPPLY_NORMS[self.norm_combo.currentIndex()]

    def _climate(self) -> str:
        return self.climate_combo.currentText()

    def reload(self):
        self.table.setRowCount(0)
        self._rows = [dict(r) for r in self.db.get_supply_norms(self._norm(), self._climate())]
        for i, r in enumerate(self._rows):
            self.table.insertRow(i)
            name_item = QTableWidgetItem(r["item_name"] or "")
            name_item.setData(Qt.ItemDataRole.UserRole, r["id"])
            self.table.setItem(i, 0, name_item)
            self.table.setItem(i, 1, _CodeSortTableItem(r["base_code"] or ""))
            self.table.setItem(i, 2, QTableWidgetItem(str(r["quantity"])))
            self.table.setItem(i, 3, QTableWidgetItem("" if r["wear_years"] is None else str(r["wear_years"])))

    def _selected_norm_row(self) -> dict | None:
        row = self.table.currentRow()
        if row < 0 or row >= len(self._rows):
            return None
        return self._rows[row]

    def on_add(self):
        dlg = NormEditDialog(self.db, self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            item_id, qty, wear = dlg.get_data()
            self.db.set_supply_norm(self._norm(), item_id, self._climate(), qty, wear)
            self.reload()

    def on_edit(self):
        r = self._selected_norm_row()
        if not r:
            QMessageBox.warning(self, "Нормы", "Выберите норму для изменения.")
            return
        dlg = NormEditDialog(self.db, self, edit_norm=r)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            item_id, qty, wear = dlg.get_data()
            self.db.set_supply_norm(self._norm(), item_id, self._climate(), qty, wear)
            self.reload()

    def on_delete(self):
        r = self._selected_norm_row()
        if not r:
            QMessageBox.warning(self, "Нормы", "Выберите норму для удаления.")
            return
        reply = QMessageBox.question(
            self, "Удаление нормы",
            f"Удалить норму «{r['item_name']}» ({self._climate()})?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply == QMessageBox.StandardButton.Yes:
            self.db.delete_supply_norm(int(r["id"]))
            self.reload()

    def on_import(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Импорт норм из сводной карточки Excel", "", "Excel (*.xlsx);;Все файлы (*)"
        )
        if not path:
            return
        count, errors = self.db.import_norms_from_excel(path, supply_norm=self._norm())
        self.reload()
        msg = f"Импортировано записей норм: {count}."
        if errors:
            msg += (
                f"\n\nПропущено (нет в номенклатуре): {len(errors)}.\n"
                + "\n".join(errors[:10])
                + ("\n…" if len(errors) > 10 else "")
            )
        QMessageBox.information(self, "Импорт норм", msg)


class SummaryCardTab(QWidget):
    """Сводная карточка: норма × люди, «на руках» и «подлежит замене» по сроку носки."""

    def __init__(self, db: DatabaseManager, parent=None):
        super().__init__(parent)
        self.db = db
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        top = QHBoxLayout()
        self.norm_combo = ComboBox()
        for n in SUPPLY_NORMS:
            self.norm_combo.addItem(SUPPLY_NORM_TITLES.get(n, n))
        top.addWidget(_fluent_caption_label("Норма:", self.norm_combo))
        top.addWidget(self.norm_combo)
        top.addSpacing(16)
        self.climate_lbl = QLabel("")
        self.climate_lbl.setObjectName("JournalHint")
        top.addWidget(self.climate_lbl)
        top.addStretch()
        self.reload_btn = PushButton("Обновить")
        top.addWidget(self.reload_btn)
        layout.addLayout(top)

        self.table_holder = QVBoxLayout()
        layout.addLayout(self.table_holder, 1)

        self.norm_combo.currentIndexChanged.connect(lambda _: self.reload())
        self.reload_btn.clicked.connect(self.reload)

    @staticmethod
    def _short_name(p: dict) -> str:
        initials = "".join((p.get("first_name") or "")[:1] + "." + (p.get("patronymic") or "")[:1] + ".")
        return f"{p.get('last_name', '')} {initials}".strip()

    def reload(self):
        # пересоздаём таблицу: число колонок зависит от количества людей
        while self.table_holder.count():
            item = self.table_holder.takeAt(0)
            w = item.widget()
            if w is not None:
                w.deleteLater()

        supply_norm = SUPPLY_NORMS[self.norm_combo.currentIndex()]
        data = self.db.get_summary_card_data(supply_norm)
        self.climate_lbl.setText(f"Климатический пояс: {data['climate']}")

        people = data["people"]
        cells = data["cells"]
        fixed = ["Н/Н", "Наименование", "Норма", "Срок, л", "Всего", "К замене"]
        headers = fixed + [self._short_name(p) for p in people]

        self.table = _create_fluent_table(self, len(headers))
        self.table.setHorizontalHeaderLabels(headers)
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hh.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        for c in range(2, len(headers)):
            hh.setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table_holder.addWidget(self.table)

        rows_data = list(data["norms"]) + list(data["extra_items"])
        for i, r in enumerate(rows_data):
            self.table.insertRow(i)
            item_id = int(r["item_id"])
            self.table.setItem(i, 0, _CodeSortTableItem(r["base_code"] or ""))
            self.table.setItem(i, 1, QTableWidgetItem(r["item_name"] or ""))
            self.table.setItem(i, 2, QTableWidgetItem("—" if r.get("quantity") is None else str(r["quantity"])))
            self.table.setItem(i, 3, QTableWidgetItem("—" if r.get("wear_years") is None else str(r["wear_years"])))

            total = 0
            replace = 0
            person_cells: list[str] = []
            for p in people:
                cell = cells.get((int(p["id"]), item_id))
                bal = cell["balance"] if cell else 0
                rep = cell["replace"] if cell else 0
                total += bal
                replace += rep
                person_cells.append((bal, rep))
            total_item = QTableWidgetItem(str(total))
            self.table.setItem(i, 4, total_item)
            rep_item = QTableWidgetItem(str(replace))
            if replace > 0:
                rep_item.setForeground(_theme_color("danger"))
            self.table.setItem(i, 5, rep_item)
            for j, (bal, rep) in enumerate(person_cells):
                it = QTableWidgetItem(str(bal) if bal else "")
                if rep > 0:
                    it.setForeground(_theme_color("danger"))
                it.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
                self.table.setItem(i, 6 + j, it)

        if not rows_data:
            self.table.insertRow(0)
            self.table.setItem(0, 1, QTableWidgetItem("Нормы не заданы — заполните в разделе «Нормы снабжения»"))


class PersonnelTab(QWidget):
    """Личный состав для карточек учёта: список, настройки в/ч, импорт из Excel."""

    def __init__(self, db: DatabaseManager, parent=None, on_stock_changed=None):
        super().__init__(parent)
        self.db = db
        self._on_stock_changed = on_stock_changed
        self._build_ui()
        self.reload()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)

        # Настройки воинской части
        unit_row = QHBoxLayout()
        self.unit_number_edit = LineEdit()
        self.unit_number_edit.setFixedWidth(120)
        self.unit_number_edit.setText(self.db.get_setting("unit_number", ""))
        self.unit_number_edit.setPlaceholderText("45118")
        self.climate_combo = ComboBox()
        for c in CLIMATES:
            self.climate_combo.addItem(c)
        cur_climate = normalize_climate(self.db.get_setting("unit_climate", "холодный"))
        self.climate_combo.setCurrentIndex(CLIMATES.index(cur_climate))
        unit_row.addWidget(_fluent_caption_label("Войсковая часть:", self.unit_number_edit))
        unit_row.addWidget(self.unit_number_edit)
        unit_row.addSpacing(16)
        unit_row.addWidget(_fluent_caption_label("Климатический пояс:", self.climate_combo))
        unit_row.addWidget(self.climate_combo)
        unit_row.addStretch()
        layout.addLayout(unit_row)

        top_row = QHBoxLayout()
        self.search_edit = LineEdit()
        self.search_edit.setPlaceholderText("По фамилии, званию, подразделению…")
        top_row.addWidget(_fluent_caption_label("Поиск:", self.search_edit))
        top_row.addWidget(self.search_edit, 1)
        layout.addLayout(top_row)

        self.table = _create_fluent_table(self, 8)
        self.table.setHorizontalHeaderLabels(
            ["ФИО", "Звание", "Подразделение", "Норма", "Размер одежды", "Обувь", "Гол. убор", "Статус"]
        )
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        for c in range(1, 8):
            hh.setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSortingEnabled(True)
        layout.addWidget(self.table, 1)

        btn_row = QHBoxLayout()
        self.add_btn = PushButton("Добавить")
        self.edit_btn = PushButton("Редактировать")
        self.status_btn = PushButton("Исключить / вернуть")
        self.delete_btn = PushButton("Удалить")
        self.delete_btn.setObjectName("DangerBtn")
        self.import_btn = _make_export_btn(FluentIcon.FOLDER, "Загрузить из Excel")
        btn_row.addWidget(self.add_btn)
        btn_row.addWidget(self.edit_btn)
        btn_row.addWidget(self.status_btn)
        btn_row.addWidget(self.delete_btn)
        btn_row.addWidget(self.import_btn)
        btn_row.addStretch()
        layout.addLayout(btn_row)

        ops_row = QHBoxLayout()
        self.issue_btn = PrimaryPushButton("Выдать")
        self.return_btn = PushButton("Принять сдачу")
        self.card_btn = PushButton("Карточка")
        self.export_pdf_btn = _make_export_btn(FluentIcon.PRINT, "Экспорт карточек в PDF")
        ops_row.addWidget(self.issue_btn)
        ops_row.addWidget(self.return_btn)
        ops_row.addWidget(self.card_btn)
        ops_row.addWidget(self.export_pdf_btn)
        ops_row.addStretch()
        layout.addLayout(ops_row)

        self.add_btn.clicked.connect(self.on_add)
        self.edit_btn.clicked.connect(self.on_edit)
        self.status_btn.clicked.connect(self.on_toggle_status)
        self.delete_btn.clicked.connect(self.on_delete)
        self.import_btn.clicked.connect(self.on_import_from_excel)
        self.issue_btn.clicked.connect(lambda: self._on_person_operation("ISSUE"))
        self.return_btn.clicked.connect(lambda: self._on_person_operation("RETURN"))
        self.card_btn.clicked.connect(self.on_card)
        self.export_pdf_btn.clicked.connect(self.on_export_cards_pdf)
        self.table.cellDoubleClicked.connect(lambda *_: self.on_edit())
        self.search_edit.textChanged.connect(lambda _: self.reload())
        self.unit_number_edit.editingFinished.connect(self._save_unit_settings)
        self.climate_combo.currentTextChanged.connect(lambda _: self._save_unit_settings())

    def _save_unit_settings(self):
        self.db.set_setting("unit_number", self.unit_number_edit.text().strip())
        self.db.set_setting("unit_climate", self.climate_combo.currentText())

    def _selected_person_id(self) -> int | None:
        row = self.table.currentRow()
        if row < 0:
            return None
        it = self.table.item(row, 0)
        if not it:
            return None
        pid = it.data(Qt.ItemDataRole.UserRole)
        return int(pid) if pid is not None else None

    def reload(self):
        self.table.setSortingEnabled(False)
        self.table.setRowCount(0)
        rows = self.db.get_personnel(self.search_edit.text())
        for i, p in enumerate(rows):
            self.table.insertRow(i)
            fio = " ".join(x for x in (p["last_name"], p["first_name"], p["patronymic"]) if x)
            fio_item = QTableWidgetItem(fio)
            fio_item.setData(Qt.ItemDataRole.UserRole, p["id"])
            self.table.setItem(i, 0, fio_item)
            self.table.setItem(i, 1, QTableWidgetItem(p["rank"] or ""))
            self.table.setItem(i, 2, QTableWidgetItem(p["subdivision"] or ""))
            self.table.setItem(i, 3, QTableWidgetItem(p["supply_norm"] or ""))
            self.table.setItem(i, 4, QTableWidgetItem(p["clothing_size"] or ""))
            self.table.setItem(i, 5, QTableWidgetItem(p["footwear"] or ""))
            self.table.setItem(i, 6, QTableWidgetItem(p["headwear"] or ""))
            excluded = p["status"] == "excluded"
            status_item = QTableWidgetItem("Исключён" if excluded else "В списке")
            if excluded:
                status_item.setForeground(_theme_color("danger"))
            self.table.setItem(i, 7, status_item)
        self.table.setSortingEnabled(True)

    def on_add(self):
        dlg = PersonDialog(self.db, self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            self.db.add_person(dlg.get_data())
            self.reload()

    def on_edit(self):
        pid = self._selected_person_id()
        if pid is None:
            QMessageBox.warning(self, "Личный состав", "Выберите человека для редактирования.")
            return
        dlg = PersonDialog(self.db, self, edit_person_id=pid)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            self.db.update_person(pid, dlg.get_data())
            self.reload()

    def on_toggle_status(self):
        pid = self._selected_person_id()
        if pid is None:
            QMessageBox.warning(self, "Личный состав", "Выберите человека.")
            return
        p = self.db.get_person(pid)
        if not p:
            return
        if p["status"] == "active":
            order, ok = QInputDialog.getText(
                self, "Исключение", "Приказ об исключении (номер и дата):"
            )
            if not ok:
                return
            self.db.set_person_status(pid, "excluded", order.strip())
        else:
            self.db.set_person_status(pid, "active", "")
        self.reload()

    def on_delete(self):
        pid = self._selected_person_id()
        if pid is None:
            QMessageBox.warning(self, "Личный состав", "Выберите человека для удаления.")
            return
        p = self.db.get_person(pid)
        if not p:
            return
        fio = " ".join(x for x in (p["last_name"], p["first_name"], p["patronymic"]) if x)
        reply = QMessageBox.question(
            self,
            "Подтверждение удаления",
            f"Удалить «{fio}» и всю историю выдачи по его карточке?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        self.db.delete_person(pid)
        self.reload()

    def _on_person_operation(self, mode: str):
        pid = self._selected_person_id()
        if pid is None:
            QMessageBox.warning(self, "Личный состав", "Выберите человека.")
            return
        p = self.db.get_person(pid)
        if not p:
            return
        if p["status"] != "active":
            QMessageBox.warning(self, "Личный состав", "Человек исключён из списка — операции недоступны.")
            return
        dlg = PersonOperationDialog(self.db, p, mode, self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            self.reload()
            if callable(self._on_stock_changed):
                self._on_stock_changed()

    def on_card(self):
        pid = self._selected_person_id()
        if pid is None:
            QMessageBox.warning(self, "Личный состав", "Выберите человека.")
            return
        p = self.db.get_person(pid)
        if not p:
            return
        PersonCardDialog(self.db, p, self).exec()

    def on_export_cards_pdf(self):
        menu = QMenu(self)
        act_one = menu.addAction("Текущая карточка")
        act_sel = menu.addAction("Выбранные карточки…")
        act_all = menu.addAction("Все карточки")
        act = menu.exec(self.export_pdf_btn.mapToGlobal(self.export_pdf_btn.rect().bottomLeft()))
        if act is None:
            return

        if act is act_one:
            pid = self._selected_person_id()
            if pid is None:
                QMessageBox.warning(self, "Экспорт", "Выберите человека в списке.")
                return
            p = self.db.get_person(pid)
            ids = [pid]
            default_name = f"Карточка_{p['last_name']}.pdf" if p else "Карточка.pdf"
        elif act is act_sel:
            dlg = PersonSelectDialog(self.db, self)
            if dlg.exec() != QDialog.DialogCode.Accepted:
                return
            ids = dlg.selected_ids()
            default_name = "Карточки_учёта.pdf"
        else:
            ids = [int(p["id"]) for p in self.db.get_personnel()]
            if not ids:
                QMessageBox.information(self, "Экспорт", "В списке личного состава никого нет.")
                return
            default_name = "Карточки_учёта_все.pdf"

        path, _ = QFileDialog.getSaveFileName(self, "Экспорт карточек в PDF", default_name, "PDF (*.pdf)")
        if not path:
            return
        if not path.endswith(".pdf"):
            path += ".pdf"
        if _export_person_cards_pdf(self.db, path, ids):
            QMessageBox.information(self, "Экспорт", f"Экспортировано карточек: {len(ids)}.")
        else:
            QMessageBox.warning(self, "Ошибка", "Не удалось экспортировать. Установите: pip install reportlab")

    def on_import_from_excel(self):
        path, _ = QFileDialog.getOpenFileName(
            self,
            "Загрузить список личного состава из Excel",
            "",
            "Excel (*.xlsx);;Все файлы (*)",
        )
        if not path:
            return
        added, updated, errors = self.db.import_personnel_from_excel(path)
        if added == 0 and updated == 0 and errors:
            QMessageBox.warning(
                self, "Ошибка импорта",
                "Импорт не выполнен.\n\n" + "\n".join(errors[:10]) + ("\n…" if len(errors) > 10 else ""),
            )
            return
        self.reload()
        msg = f"Добавлено: {added}, обновлено: {updated}."
        if errors:
            msg += "\n\nПредупреждения:\n" + "\n".join(errors[:10]) + ("\n…" if len(errors) > 10 else "")
        QMessageBox.information(self, "Импорт из Excel", msg)


class MainWindow(FluentWindow):
    def __init__(self, app: QApplication):
        super().__init__()
        self._app = app
        self._theme = QSettings("LTO2", "App").value(THEME_SETTINGS_KEY, "light", type=str)
        global _current_theme
        _current_theme = self._theme
        setTheme(Theme.DARK if self._theme == "dark" else Theme.LIGHT)
        _script_dir = os.path.dirname(os.path.abspath(__file__))
        self.setWindowTitle("ЛТО — Складской учёт")
        _icon_path = os.path.join(_script_dir, "icon.ico")
        if os.path.isfile(_icon_path):
            self.setWindowIcon(QIcon(_icon_path))
        else:
            self.setWindowIcon(FluentIcon.APPLICATION.qicon())
        self.resize(1200, 720)
        self.setMinimumSize(900, 580)

        db_path = os.path.join(_script_dir, DB_NAME)
        logger.info("Using database: %s (exists: %s)", db_path, os.path.exists(db_path))
        self.db = DatabaseManager(db_path)

        self._build_ui()
        self._refresh_export_button_icons()

    def _refresh_export_button_icons(self) -> None:
        """Обновляет QIcon у кнопок экспорта после смены темы Fluent."""
        for btn in self.findChildren(QToolButton):
            if btn.objectName() != "ExportBtn":
                continue
            fi = getattr(btn, "_fluent_export_icon", None)
            if fi is not None:
                btn.setIcon(fi)

    def _work_orders_nav_icon(self) -> QIcon:
        return FluentIcon.CERTIFICATE.qicon()

    def _build_ui(self):
        self.nomenclature_tab = NomenclatureTab(self.db, self)
        self.stock_tab = StockTab(self.db, on_total_changed=self._on_stock_total_changed, parent=self)
        self.journal_tab = JournalTab(
            self.db,
            on_data_changed=lambda: (self.stock_tab.reload(), self.work_orders_tab.reload()),
            parent=self,
        )
        self.operations_tab = OperationsTab(
            self.db,
            stock_tab_updater=self.stock_tab.reload,
            refresh_journal=self.journal_tab.load_journal,
            refresh_work_orders=lambda: self.work_orders_tab.reload(),
            parent=self,
        )
        self.work_orders_tab = WorkOrdersTab(self.db, self)
        self.personnel_tab = PersonnelTab(
            self.db,
            self,
            on_stock_changed=lambda: (self.stock_tab.reload(), self.journal_tab.load_journal()),
        )
        self.norms_tab = NormsTab(self.db, self)
        self.summary_card_tab = SummaryCardTab(self.db, self)
        self.units_tab = UnitsTab(
            self.db,
            units_changed_callback=lambda: (
                self.operations_tab.load_units(),
                self.journal_tab.load_units(),
                self.work_orders_tab.reload(),
            ),
            parent=self,
        )

        self.navigationInterface.addItemHeader("СКЛАД", NavigationItemPosition.TOP)

        self.page_stock = _FluentPage("pageStock", self.stock_tab, self)
        self.page_stock.page_breadcrumb.setText("Склад / Остатки")
        t0 = getattr(self.stock_tab, "_total_stock", 0)
        self.page_stock.page_title.setText(f"Остатки на складе · {t0}")
        self.addSubInterface(self.page_stock, FluentIcon.SHOPPING_CART.qicon(), "Остатки на складе")

        self.navigationInterface.addItemHeader("ОПЕРАЦИИ", NavigationItemPosition.TOP)

        self.page_journal = _FluentPage("pageJournal", self.journal_tab, self)
        self.page_journal.page_breadcrumb.setText("Операции / Журнал")
        self.page_journal.page_title.setText("Журнал операций")
        self.addSubInterface(self.page_journal, FluentIcon.HISTORY.qicon(), "Журнал операций")

        self.page_conduct = _FluentPage("pageConduct", self.operations_tab, self)
        self.page_conduct.page_breadcrumb.setText("Операции / Провести")
        self.page_conduct.page_title.setText("Проведение операций")
        self.addSubInterface(self.page_conduct, FluentIcon.SYNC.qicon(), "Проведение")

        self.page_work_orders = _FluentPage("pageWorkOrders", self.work_orders_tab, self)
        self.page_work_orders.page_breadcrumb.setText("Операции / Наряды")
        self.page_work_orders.page_title.setText("Наряды")
        self.addSubInterface(self.page_work_orders, self._work_orders_nav_icon(), "Наряды")

        self.navigationInterface.addItemHeader("КАРТОЧКИ УЧЁТА", NavigationItemPosition.TOP)

        self.page_personnel = _FluentPage("pagePersonnel", self.personnel_tab, self)
        self.page_personnel.page_breadcrumb.setText("Карточки учёта / Личный состав")
        self.page_personnel.page_title.setText("Личный состав")
        self.addSubInterface(
            self.page_personnel,
            getattr(FluentIcon, "CONTACT", FluentIcon.PEOPLE).qicon(),
            "Личный состав",
        )

        self.page_summary = _FluentPage("pageSummaryCard", self.summary_card_tab, self)
        self.page_summary.page_breadcrumb.setText("Карточки учёта / Сводная карточка")
        self.page_summary.page_title.setText("Сводная карточка")
        self.addSubInterface(
            self.page_summary,
            getattr(FluentIcon, "GRID", FluentIcon.APPLICATION).qicon(),
            "Сводная карточка",
        )

        self.navigationInterface.addItemHeader("СПРАВОЧНИКИ", NavigationItemPosition.TOP)

        self.page_nomenclature = _FluentPage("pageNomenclature", self.nomenclature_tab, self)
        self.page_nomenclature.page_breadcrumb.setText("Справочники / Номенклатура")
        self.page_nomenclature.page_title.setText("Номенклатор")
        self.addSubInterface(self.page_nomenclature, FluentIcon.LIBRARY.qicon(), "Номенклатор")

        self.page_units = _FluentPage("pageUnits", self.units_tab, self)
        self.page_units.page_breadcrumb.setText("Справочники / Подразделения")
        self.page_units.page_title.setText("Подразделения")
        self.addSubInterface(self.page_units, FluentIcon.PEOPLE.qicon(), "Подразделения")

        self.page_norms = _FluentPage("pageNorms", self.norms_tab, self)
        self.page_norms.page_breadcrumb.setText("Справочники / Нормы снабжения")
        self.page_norms.page_title.setText("Нормы снабжения")
        self.addSubInterface(
            self.page_norms,
            getattr(FluentIcon, "DICTIONARY", FluentIcon.LIBRARY).qicon(),
            "Нормы снабжения",
        )

        self._theme_nav_btn = NavigationToolButton(FluentIcon.PALETTE)
        self._sync_theme_nav_tooltip()
        self.navigationInterface.addWidget(
            "navThemeToggle",
            self._theme_nav_btn,
            onClick=self._toggle_theme,
            position=NavigationItemPosition.BOTTOM,
        )

        self.stackedWidget.currentChanged.connect(self._on_fluent_interface_changed)

    def _sync_theme_nav_tooltip(self):
        self._theme_nav_btn.setToolTip(
            "Переключить на светлую тему" if self._theme == "dark" else "Переключить на тёмную тему"
        )

    def _on_fluent_interface_changed(self, index: int):
        w = self.stackedWidget.widget(index)
        if w is None:
            return
        key = w.objectName()
        if key == "pageWorkOrders":
            self.work_orders_tab.reload()
        elif key == "pageNomenclature":
            self.nomenclature_tab.reload()

    def _on_stock_total_changed(self, total: int):
        page = getattr(self, "page_stock", None)
        if page:
            page.page_title.setText(f"Остатки на складе · {total}")

    def _toggle_theme(self):
        """Переключает тему Fluent и сохраняет выбор."""
        self._theme = "dark" if self._theme == "light" else "light"
        global _current_theme
        _current_theme = self._theme
        QSettings("LTO2", "App").setValue(THEME_SETTINGS_KEY, self._theme)
        setTheme(Theme.DARK if self._theme == "dark" else Theme.LIGHT)
        self._sync_theme_nav_tooltip()
        _apply_application_stylesheet(self._app)
        self._refresh_export_button_icons()
        self.stock_tab.reload()
        self.work_orders_tab.reload()
        self.operations_tab.repaint_search_for_theme()

    def closeEvent(self, event: QCloseEvent) -> None:
        db = getattr(self, "db", None)
        if db is not None:
            try:
                db.close()
            except Exception:
                logger.exception("Failed to close database")
            self.db = None
        super().closeEvent(event)


def main():
    global _current_theme
    _setup_logging()

    app = QApplication(sys.argv)

    _font_family = "Inter"
    _fonts_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
    for _fname in ("Inter-Regular.ttf", "Inter-Medium.ttf", "Inter-SemiBold.ttf", "Inter-Bold.ttf"):
        _fpath = os.path.join(_fonts_dir, _fname)
        if os.path.exists(_fpath):
            QFontDatabase.addApplicationFont(_fpath)
    app.setFont(QFont(_font_family, 10))

    _theme = QSettings("LTO2", "App").value(THEME_SETTINGS_KEY, "light", type=str)
    _current_theme = _theme
    app.setStyle("Fusion")
    setTheme(Theme.DARK if _theme == "dark" else Theme.LIGHT)
    _apply_application_stylesheet(app)

    window = MainWindow(app)
    window.show()
    app.exec()


if __name__ == "__main__":
    main()

