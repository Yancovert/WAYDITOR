import fs from "node:fs";
import path from "node:path";

const androidJavaRoot = path.resolve(process.cwd(), "src-tauri/gen/android/app/src/main/java");

function findMainActivity(dir) {
    if (!fs.existsSync(dir)) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const nested = findMainActivity(full);
            if (nested) return nested;
        } else if (entry.isFile() && entry.name === "MainActivity.kt") {
            return full;
        }
    }
    return null;
}

const mainActivityPath = findMainActivity(androidJavaRoot);
if (!mainActivityPath) {
    console.error(`MainActivity.kt not found under ${androidJavaRoot}`);
    process.exit(1);
}

const existing = fs.readFileSync(mainActivityPath, "utf8");
const pkgMatch = existing.match(/^package\s+([^\s;]+)/m);
const pkg = pkgMatch ? pkgMatch[1] : "com.yancovert.wayditor";

// android 15+ enforces edge-to-edge and android webview often returns 0 for env(safe-area-inset-*),
// so pad the root content view directly with system bars, display cutouts, and ime insets
const patched = `package ${pkg}

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val bg = Color.parseColor("#16171a")
    window.decorView.setBackgroundColor(bg)
    WindowCompat.setDecorFitsSystemWindows(window, false)

    if (Build.VERSION.SDK_INT < 35) {
      @Suppress("DEPRECATION")
      window.statusBarColor = bg
      @Suppress("DEPRECATION")
      window.navigationBarColor = bg
    }

    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = false
    controller.isAppearanceLightNavigationBars = false

    val content = findViewById<View>(android.R.id.content) ?: return
    content.setBackgroundColor(bg)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(content)
  }
}
`;

fs.writeFileSync(mainActivityPath, patched, "utf8");
console.log(`patched android safe-area insets in ${path.relative(process.cwd(), mainActivityPath)}`);
