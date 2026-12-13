#!/usr/bin/env python3
"""Manual Android build for pilah (no Gradle): aapt2 + kotlinc + d8 +
zipalign + apksigner. The app has zero external dependencies, so this
only needs the platform android.jar and the Kotlin stdlib.

Prereqs:
  - Web bundle built in device mode and copied into assets:
        VITE_PILAH_MODE=device npm run build
        cp -r dist/web android/app/src/main/assets/www
  - SDK at ~/workspace/android-sdk (platforms/android-34,
    build-tools/34.0.0, kotlin/kotlinc).
  - JDK 17 on PATH.

Usage: python3 android/tools/build_manual.py
Output: ~/workspace/your_files/pilah-v1.0.0.apk (override with APK_OUT).
"""
import glob
import os
import shutil
import subprocess
import zipfile

HOME = os.path.expanduser("~")
APP = os.path.join(HOME, "workspace", "pilah", "android")
SDK = os.path.join(HOME, "workspace", "android-sdk")
AAPT2 = os.path.join(SDK, "build-tools", "34.0.0", "aapt2")
D8 = os.path.join(SDK, "build-tools", "34.0.0", "d8")
ZIPALIGN = os.path.join(SDK, "build-tools", "34.0.0", "zipalign")
APKSIGNER = os.path.join(SDK, "build-tools", "34.0.0", "apksigner")
ANDROID_JAR = os.path.join(SDK, "platforms", "android-34", "android.jar")
KOTLINC = os.path.join(SDK, "kotlin", "kotlinc", "bin", "kotlinc")
KOTLIN_STDLIB = os.path.join(SDK, "kotlin", "kotlinc", "lib", "kotlin-stdlib.jar")

BUILD = os.path.join(APP, "build", "manual")
COMPILED = os.path.join(BUILD, "compiled")
GEN = os.path.join(BUILD, "gen")
CLASSES = os.path.join(BUILD, "classes")
DEX = os.path.join(BUILD, "dex")
SRC = os.path.join(APP, "app", "src", "main")
KEYSTORE = os.path.join(BUILD, "debug.keystore")


def run(cmd):
    print("+", " ".join(str(c) for c in cmd))
    r = subprocess.run(cmd)
    if r.returncode != 0:
        raise SystemExit(f"FAILED ({r.returncode}): {' '.join(str(c) for c in cmd)}")


def main():
    www_index = os.path.join(SRC, "assets", "www", "index.html")
    if not os.path.exists(www_index):
        raise SystemExit(
            "Web bundle missing: run `VITE_PILAH_MODE=device npm run build` "
            "then copy dist/web to android/app/src/main/assets/www"
        )
    for d in (COMPILED, GEN, CLASSES, DEX):
        os.makedirs(d, exist_ok=True)

    # Launcher icons are generated (not committed as binaries).
    icon_src = os.path.join(SRC, "res", "mipmap-xxxhdpi", "ic_launcher.png")
    if not os.path.exists(icon_src):
        from PIL import Image, ImageDraw
        size = 1024
        k = size / 256
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        from PIL import ImageChops
        def bez(p0, p1, p2, p3, n=240):
            out = []
            for i in range(n + 1):
                t = i / n
                x = (1-t)**3*p0[0] + 3*(1-t)**2*t*p1[0] + 3*(1-t)*t*t*p2[0] + t**3*p3[0]
                y = (1-t)**3*p0[1] + 3*(1-t)**2*t*p1[1] + 3*(1-t)*t*t*p2[1] + t**3*p3[1]
                out.append((x, y))
            return out
        curve = (bez((34, 100), (76, 88), (104, 92), (126, 108))
                 + bez((126, 108), (148, 124), (178, 134), (222, 130)))
        d.rounded_rectangle([0, 0, 255 * k, 255 * k], radius=56 * k,
                            fill=(24, 27, 26, 255))
        layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ImageDraw.Draw(layer).rounded_rectangle(
            [48 * k, 52 * k, 208 * k, 140 * k], radius=36 * k,
            fill=(167, 171, 168, 255))
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).polygon(
            [(0, 0), (size, 0)]
            + [(x * k, (y - 8) * k) for x, y in reversed(curve)]
            + [(0, (curve[0][1] - 8) * k)], fill=255)
        layer.putalpha(ImageChops.darker(layer.split()[3], mask))
        img.alpha_composite(layer)
        layer2 = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ImageDraw.Draw(layer2).rounded_rectangle(
            [48 * k, 112 * k, 208 * k, 204 * k], radius=36 * k,
            fill=(236, 235, 231, 255))
        mask2 = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask2).polygon(
            [(x * k, (y + 8) * k) for x, y in curve] + [(size, size), (0, size)],
            fill=255)
        layer2.putalpha(ImageChops.darker(layer2.split()[3], mask2))
        img.alpha_composite(layer2)
        for folder, px in [("mipmap-mdpi", 48), ("mipmap-hdpi", 72),
                           ("mipmap-xhdpi", 96), ("mipmap-xxhdpi", 144),
                           ("mipmap-xxxhdpi", 192)]:
            out_dir = os.path.join(SRC, "res", folder)
            os.makedirs(out_dir, exist_ok=True)
            icon = img.resize((px, px), Image.LANCZOS)
            icon.save(os.path.join(out_dir, "ic_launcher.png"))
            icon.save(os.path.join(out_dir, "ic_launcher_round.png"))

    # 1. Compile resources.
    app_flat = os.path.join(COMPILED, "app.zip")
    run([AAPT2, "compile", "--dir", os.path.join(SRC, "res"), "-o", app_flat])

    # 2. Link: APK skeleton + R.java, assets bundled from src/main/assets.
    unsigned_apk = os.path.join(BUILD, "app-unsigned.apk")
    run([
        AAPT2, "link", "-o", unsigned_apk,
        "-I", ANDROID_JAR,
        "--manifest", os.path.join(SRC, "AndroidManifest.xml"),
        "--java", GEN,
        "--min-sdk-version", "26",
        "--target-sdk-version", "34",
        "--version-code", os.environ.get("VERSION_CODE", "1"),
        "--version-name", os.environ.get("VERSION_NAME", "1.0.0"),
        "--auto-add-overlay",
        "-A", os.path.join(SRC, "assets"),
        "-R", app_flat,
    ])

    # 3. Compile R.java + Kotlin sources.
    r_java = glob.glob(os.path.join(GEN, "**", "R.java"), recursive=True)
    if r_java:
        run(["javac", "-cp", ANDROID_JAR, "-d", CLASSES] + r_java)
    kt_files = glob.glob(os.path.join(SRC, "java", "**", "*.kt"), recursive=True)
    run([KOTLINC, "-jvm-target", "17", "-cp", ANDROID_JAR + ":" + CLASSES,
         "-d", CLASSES] + kt_files)

    # 4. Dex program classes + Kotlin stdlib.
    program_jar = os.path.join(BUILD, "program.jar")
    if os.path.exists(program_jar):
        os.remove(program_jar)
    run(["jar", "cf", program_jar, "-C", CLASSES, "."])
    for old in glob.glob(os.path.join(DEX, "classes*.dex")):
        os.remove(old)
    run([D8, "--lib", ANDROID_JAR, "--min-api", "26", "--release",
         "--output", DEX, program_jar, KOTLIN_STDLIB])

    # 5. Add dex files to the APK.
    dex_files = sorted(glob.glob(os.path.join(DEX, "classes*.dex")))
    print(f"dex files: {[os.path.basename(f) for f in dex_files]}")
    with zipfile.ZipFile(unsigned_apk, "a", zipfile.ZIP_DEFLATED) as z:
        for dex in dex_files:
            z.write(dex, os.path.basename(dex))

    # 6. Align + sign (debug keystore; sideload build).
    aligned_apk = os.path.join(BUILD, "app-aligned.apk")
    out_apk = os.environ.get(
        "APK_OUT",
        os.path.join(HOME, "workspace", "your_files", "pilah-v1.0.0.apk"),
    )
    os.makedirs(os.path.dirname(out_apk), exist_ok=True)
    run([ZIPALIGN, "-f", "4", unsigned_apk, aligned_apk])
    if not os.path.exists(KEYSTORE):
        run(["keytool", "-genkeypair", "-keystore", KEYSTORE,
             "-alias", "androiddebugkey", "-storepass", "android",
             "-keypass", "android", "-keyalg", "RSA", "-keysize", "2048",
             "-validity", "10000",
             "-dname", "CN=Android Debug,O=Android,C=US"])
    run([APKSIGNER, "sign", "--ks", KEYSTORE, "--ks-key-alias", "androiddebugkey",
         "--ks-pass", "pass:android", "--key-pass", "pass:android",
         "--out", out_apk, aligned_apk])
    run([APKSIGNER, "verify", "--verbose", out_apk])
    print("APK:", out_apk, os.path.getsize(out_apk), "bytes")


if __name__ == "__main__":
    main()
