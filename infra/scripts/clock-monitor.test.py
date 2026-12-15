import importlib.util
import pathlib
import unittest
spec = importlib.util.spec_from_file_location("monitor", pathlib.Path(__file__).with_name("isabele-clock-monitor.py"))
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)

class Classificacao(unittest.TestCase):
    def test_limites(self):
        for sync, offset, esperado in [
            (True, 0, "normal"), (True, -1, "normal"), (True, 1.01, "alerta"),
            (True, -5, "alerta"), (True, 5.01, "critico"), (True, -22.696, "critico"),
            (False, 0, "critico"), (True, None, "critico")
        ]:
            self.assertEqual(monitor.classificar(sync, offset), esperado)

if __name__ == "__main__":
    unittest.main()
