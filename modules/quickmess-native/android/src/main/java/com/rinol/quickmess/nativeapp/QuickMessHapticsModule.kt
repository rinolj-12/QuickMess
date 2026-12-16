package com.rinol.quickmess.nativeapp

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Lightweight, zero-allocation semantic haptics module for QuickMess.
 *
 * Uses VibrationEffect.Composition primitives on API 30+/31+ with cached capability checks,
 * falling back cleanly through predefined effects (API 29), one-shot/waveform (API 26-28),
 * and legacy Vibration API (API 24-25).
 *
 * Always tags vibrations with USAGE_HARDWARE_FEEDBACK (API 33+) or USAGE_ASSISTANCE_SONIFICATION (API 26-32)
 * so the in-app intensity slider gets full LRA headroom on Samsung One UI without being capped
 * by the system touch-vibration ceiling.
 * Does NOT use Android 16+ envelope effects.
 */
class QuickMessHapticsModule : Module() {
  private var initialized = false
  private var vibrator: Vibrator? = null
  private var hasVibrator = false

  // Cached primitive support flags (API 30+/31+)
  private var supportsClick = false
  private var supportsTick = false
  private var supportsLowTick = false
  private var supportsThud = false
  private var supportsQuickRise = false
  private var supportsQuickFall = false

  // Cached attribute objects
  private val feedbackVibrationAttrs: VibrationAttributes? by lazy {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      VibrationAttributes.Builder()
        .setUsage(VibrationAttributes.USAGE_HARDWARE_FEEDBACK)
        .build()
    } else {
      null
    }
  }

  private val sonificationAudioAttrs: AudioAttributes? by lazy {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
    } else {
      null
    }
  }

  private fun ensureInitialized() {
    if (initialized) return
    initialized = true
    val ctx = appContext.reactContext ?: return
    val v: Vibrator? = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val mgr = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        mgr?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
    } catch (_: Throwable) {
      null
    }

    vibrator = v
    hasVibrator = try {
      v?.hasVibrator() == true
    } catch (_: Throwable) {
      false
    }

    if (!hasVibrator || v == null) return

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        supportsClick = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK)
        supportsTick = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)
        supportsThud = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_THUD)
        supportsQuickRise = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE)
        supportsQuickFall = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_QUICK_FALL)
      } catch (_: Throwable) {
        // Leave false; falls back to predefined/waveform
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        supportsLowTick = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_LOW_TICK)
      } catch (_: Throwable) {
        supportsLowTick = false
      }
    }
  }

  private fun dispatchEffect(effect: VibrationEffect) {
    val v = vibrator ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val attrs = feedbackVibrationAttrs
      if (attrs != null) {
        v.vibrate(effect, attrs)
        return
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      @Suppress("DEPRECATION")
      v.vibrate(effect, sonificationAudioAttrs)
    }
  }

  private fun scalePrim(baseScale: Float, intensity: Float): Float {
    return (baseScale * intensity).coerceIn(0.1f, 1.0f)
  }

  private fun scaleAmp(baseAmp: Int, intensity: Float): Int {
    if (baseAmp <= 0) return 0
    return (baseAmp * intensity).toInt().coerceIn(1, 255)
  }

  private fun dispatchLegacy(durationMs: Long) {
    val v = vibrator ?: return
    @Suppress("DEPRECATION")
    v.vibrate(durationMs)
  }

  private fun dispatchLegacyPattern(pattern: LongArray) {
    val v = vibrator ?: return
    @Suppress("DEPRECATION")
    v.vibrate(pattern, -1)
  }

  private fun playComposed(effectName: String, intensity: Float): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false

    val comp = VibrationEffect.startComposition()
    val ok = when (effectName) {
      "tick" -> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && supportsLowTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_LOW_TICK, scalePrim(0.75f, intensity))
          true
        } else if (supportsTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.65f, intensity))
          true
        } else {
          false
        }
      }

      "tap" -> {
        if (supportsTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.85f, intensity))
          true
        } else {
          false
        }
      }

      "toggleOn" -> {
        if (supportsClick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(0.95f, intensity))
          true
        } else {
          false
        }
      }

      "detent" -> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && supportsLowTick && supportsTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_LOW_TICK, scalePrim(0.90f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.75f, intensity), 12)
          true
        } else if (supportsTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.85f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.65f, intensity), 12)
          true
        } else {
          false
        }
      }

      "heavy" -> {
        if (supportsClick && supportsThud) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_THUD, scalePrim(0.85f, intensity), 0)
          true
        } else if (supportsClick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity))
          true
        } else {
          false
        }
      }

      "reject" -> {
        if (supportsClick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity), 45)
          true
        } else {
          false
        }
      }

      "success" -> {
        if (supportsTick && supportsClick && supportsThud) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.85f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity), 60)
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_THUD, scalePrim(0.90f, intensity), 25)
          true
        } else if (supportsTick && supportsClick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.85f, intensity))
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(1.0f, intensity), 60)
          true
        } else {
          false
        }
      }

      "softFall" -> {
        if (supportsQuickFall) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_QUICK_FALL, scalePrim(0.85f, intensity))
          true
        } else if (supportsTick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scalePrim(0.65f, intensity))
          true
        } else {
          false
        }
      }

      "deep" -> {
        if (supportsThud) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_THUD, scalePrim(0.95f, intensity))
          true
        } else if (supportsClick) {
          comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scalePrim(0.95f, intensity))
          true
        } else {
          false
        }
      }

      else -> false
    }

    if (!ok) return false
    dispatchEffect(comp.compose())
    return true
  }

  private fun playFallback(effectName: String, intensity: Float) {
    // API 29+ predefined effects
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val predefinedId = when (effectName) {
        "tick", "softFall" -> VibrationEffect.EFFECT_TICK
        "tap" -> VibrationEffect.EFFECT_TICK
        "toggleOn", "detent" -> VibrationEffect.EFFECT_CLICK
        "heavy", "deep" -> VibrationEffect.EFFECT_HEAVY_CLICK
        "reject", "success" -> VibrationEffect.EFFECT_DOUBLE_CLICK
        else -> null
      }
      if (predefinedId != null) {
        dispatchEffect(VibrationEffect.createPredefined(predefinedId))
        return
      }
    }

    // API 26-28 one-shot / waveform with proportional amplitude control
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      when (effectName) {
        "tick" -> dispatchEffect(VibrationEffect.createOneShot(8, scaleAmp(90, intensity)))
        "tap" -> dispatchEffect(VibrationEffect.createOneShot(10, scaleAmp(120, intensity)))
        "toggleOn" -> dispatchEffect(VibrationEffect.createOneShot(14, scaleAmp(180, intensity)))
        "detent" -> dispatchEffect(
          VibrationEffect.createWaveform(
            longArrayOf(0, 10, 12, 8),
            intArrayOf(0, scaleAmp(160, intensity), 0, scaleAmp(90, intensity)),
            -1,
          ),
        )
        "heavy" -> dispatchEffect(VibrationEffect.createOneShot(24, scaleAmp(240, intensity)))
        "reject" -> dispatchEffect(
          VibrationEffect.createWaveform(
            longArrayOf(0, 16, 45, 16),
            intArrayOf(0, scaleAmp(200, intensity), 0, scaleAmp(200, intensity)),
            -1,
          ),
        )
        "success" -> dispatchEffect(
          VibrationEffect.createWaveform(
            longArrayOf(0, 12, 65, 20),
            intArrayOf(0, scaleAmp(150, intensity), 0, scaleAmp(220, intensity)),
            -1,
          ),
        )
        "softFall" -> dispatchEffect(VibrationEffect.createOneShot(14, scaleAmp(110, intensity)))
        "deep" -> dispatchEffect(VibrationEffect.createOneShot(28, scaleAmp(230, intensity)))
      }
      return
    }

    // API 24-25 legacy Vibrator
    when (effectName) {
      "tick", "tap" -> dispatchLegacy(10)
      "toggleOn", "softFall" -> dispatchLegacy(14)
      "detent" -> dispatchLegacyPattern(longArrayOf(0, 10, 12, 8))
      "heavy" -> dispatchLegacy(22)
      "reject" -> dispatchLegacyPattern(longArrayOf(0, 16, 45, 16))
      "success" -> dispatchLegacyPattern(longArrayOf(0, 14, 48, 22))
      "deep" -> dispatchLegacy(28)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("QuickMessHaptics")

    OnCreate {
      ensureInitialized()
    }

    Function("play") { effect: String, intensity: Float? ->
      try {
        val clamped = (intensity ?: 1.0f).coerceIn(0f, 1f)
        if (clamped <= 0f) return@Function false
        ensureInitialized()
        if (!hasVibrator) return@Function false
        if (!playComposed(effect, clamped)) {
          playFallback(effect, clamped)
        }
        return@Function true
      } catch (_: Throwable) {
        return@Function false
      }
    }
  }
}
