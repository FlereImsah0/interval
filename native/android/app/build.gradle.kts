plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.fleresjourney.intervaltimer"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.fleresjourney.intervaltimer"
        minSdk = 26
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 12
        versionName = "0.4.4"
    }

    flavorDimensions += "device"
    productFlavors {
        create("phone") { dimension = "device" }
        create("wear") { dimension = "device" }
    }

    // Avoid overlapping asset roots. Incremental builds can otherwise leave
    // stale clips in the phone WebView's voice/ directory.
    buildFeatures { buildConfig = true }
    sourceSets["main"].assets.srcDir("../../audio")
    sourceSets["wear"].assets.srcDir("../../../web/voice")
    sourceSets["phone"].assets.srcDir("../../../web")
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    jvmToolchain(21)
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    "phoneImplementation"("androidx.activity:activity:1.11.0")
    "phoneImplementation"("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
}
