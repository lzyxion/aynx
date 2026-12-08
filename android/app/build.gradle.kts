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

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
        }
        release {
            isMinifyEnabled = false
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
