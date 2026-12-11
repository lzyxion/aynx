plugins {
    id("com.android.application")
}

// 버전은 저장소 루트 package.json 한 곳에서만 올린다.
val appVersion: String = run {
    val text = providers.fileContents(rootProject.layout.projectDirectory.file("../package.json")).asText.get()
    Regex("\"version\"\\s*:\\s*\"(\\d+\\.\\d+\\.\\d+)\"").find(text)?.groupValues?.get(1)
        ?: error("package.json 에서 x.y.z 버전을 찾지 못했습니다")
}
val appVersionCode: Int = appVersion.split('.').map { it.toInt() }.let { (major, minor, patch) ->
    major * 10000 + minor * 100 + patch
}

// release 서명은 환경 변수 넷이 다 있을 때만 건다(로컬은 키 없이 서명 없는 APK). 일부만 있으면 멈춘다.
// 반쯤 설정된 CI 가 서명 없는 APK 를 릴리스에 올리지 않게 한다. 값은 로그에 찍지 않는다.
val releaseSigningVars = listOf(
    "AYNX_ANDROID_KEYSTORE",
    "AYNX_ANDROID_KEYSTORE_PASSWORD",
    "AYNX_ANDROID_KEY_ALIAS",
    "AYNX_ANDROID_KEY_PASSWORD",
)
val releaseSigning: Map<String, String>? = run {
    val values = releaseSigningVars.associateWith { providers.environmentVariable(it).orNull.orEmpty() }
    val missing = values.filterValues { it.isEmpty() }.keys
    when {
        missing.isEmpty() -> values
        missing.size == releaseSigningVars.size -> null
        else -> error("release 서명 환경 변수가 일부만 있습니다. 없는 것: ${missing.joinToString()}")
    }
}

android {
    namespace = "io.github.lzyxion.aynx"
    compileSdk {
        version = release(36)
    }

    defaultConfig {
        applicationId = "io.github.lzyxion.aynx"
        minSdk {
            version = release(29)
        }
        targetSdk {
            version = release(36)
        }
        versionCode = appVersionCode
        versionName = appVersion
    }

    releaseSigning?.let { env ->
        signingConfigs {
            create("release") {
                storeFile = file(env.getValue("AYNX_ANDROID_KEYSTORE"))
                storePassword = env.getValue("AYNX_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = env.getValue("AYNX_ANDROID_KEY_ALIAS")
                keyPassword = env.getValue("AYNX_ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
        }
        release {
            isMinifyEnabled = false
            if (releaseSigning != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.18.0")
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.webkit:webkit:1.18.0")

    testImplementation("junit:junit:4.13.2")
    // Android 의 org.json 은 JVM 단위 시험에서 스텁뿐이다.
    testImplementation("org.json:json:20250517")
}
