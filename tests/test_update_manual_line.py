"""没更新成时，手动命令上面那一行字，中英逐字（app/updater.py Updater._manual_line）。

详情里先写了别的办法时用「也可在」，手动命令是唯一的办法时用「可在」；英文两种同一句。
"""
from app import i18n
from app.updater import Updater


def _both(text):
    return i18n.render(text, "zh"), i18n.render(text, "en")


def test_the_line_above_the_manual_command_in_both_languages():
    en = "To update manually, run this command in Terminal (PowerShell on Windows):"
    assert _both(Updater._manual_line(also=True)) == ("也可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）：", en)
    assert _both(Updater._manual_line()) == ("可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）：", en)
