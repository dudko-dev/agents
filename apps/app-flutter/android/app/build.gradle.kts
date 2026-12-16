import java.io.FileInputStream
import java.security.MessageDigest
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// The upload key a release is signed with (Google Play re-signs with the app signing key):
// `android/key.properties` (git-ignored: storeFile, storePassword, keyAlias, keyPassword) or the
// environment (ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS,
// ANDROID_KEY_PASSWORD - what `.github/workflows/flutter-release.yml` sets from its secrets).
// Neither: the release is signed with the debug key, and the build says so - such a build
// cannot be uploaded to Google Play. The README's "Releasing" says how to make the key.
val keyProperties = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) FileInputStream(file).use { load(it) }
}

fun signingValue(property: String, env: String): String? =
    keyProperties.getProperty(property)?.takeIf { it.isNotBlank() }
        ?: System.getenv(env)?.takeIf { it.isNotBlank() }

val uploadStoreFile = signingValue("storeFile", "ANDROID_KEYSTORE_PATH")
val uploadStorePassword = signingValue("storePassword", "ANDROID_KEYSTORE_PASSWORD")
val uploadKeyAlias = signingValue("keyAlias", "ANDROID_KEY_ALIAS")
val uploadKeyPassword = signingValue("keyPassword", "ANDROID_KEY_PASSWORD")
val hasUploadKey = listOf(uploadStoreFile, uploadStorePassword, uploadKeyAlias, uploadKeyPassword)
    .all { it != null }

android {
    namespace = "dev.dudko.agent"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "dev.dudko.agent"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasUploadKey) {
            create("upload") {
                storeFile = rootProject.file(uploadStoreFile!!)
                storePassword = uploadStorePassword
                keyAlias = uploadKeyAlias
                keyPassword = uploadKeyPassword
            }
        }
    }

    // No lint during the release build. `lintVitalRelease` (which also runs the plugins' own
    // `lintVitalAnalyzeRelease`) crashed inside lint itself on webview_flutter_android
    // (NoSuchMethodError in JavaDocParser) - a lint bug, not a finding - and failed
    // `flutter build appbundle`. Lint is not what guards this app; its tests are.
    lint {
        checkReleaseBuilds = false
    }

    buildTypes {
        release {
            signingConfig = if (hasUploadKey) {
                signingConfigs.getByName("upload")
            } else {
                logger.lifecycle(
                    "dudko-agent: no upload key (android/key.properties or ANDROID_KEYSTORE_*): " +
                        "the release is signed with the DEBUG key and cannot go to Google Play.",
                )
                signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

// ONNX Runtime (MIT, Microsoft) for search by meaning's model on this device: Microsoft's own AAR
// from Maven Central, pinned by version AND by the SHA-256 of the file Gradle resolved - a
// different file fails the build (`checkOnnxRuntime`). The app opens its libonnxruntime.so
// through dart:ffi (lib/search/device/engine_native.dart); the Java API is not used.
val onnxRuntime = "com.microsoft.onnxruntime:onnxruntime-android:1.31.1"
val onnxRuntimeSha256 = "d4d50660300ed2c4f38ffdfd5ab5bfa3a22f995f282dda24f42ea3ea55467b49"

dependencies {
    implementation(onnxRuntime)
}

val checkOnnxRuntime by tasks.registering {
    val aar = configurations.detachedConfiguration(dependencies.create("$onnxRuntime@aar"))
        .apply { isTransitive = false }
    inputs.files(aar)
    doLast {
        val file = aar.singleFile
        val sha = MessageDigest.getInstance("SHA-256").digest(file.readBytes())
            .joinToString("") { "%02x".format(it) }
        if (sha != onnxRuntimeSha256) {
            throw GradleException("$onnxRuntime is not the pinned file: ${file.name} is $sha")
        }
    }
}

tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(checkOnnxRuntime) }
