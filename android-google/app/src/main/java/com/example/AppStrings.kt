package com.example

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

object AppLocale {

    private const val PREFS_NAME = "app_settings"
    private const val KEY_LANGUAGE = "language"

    const val ENGLISH = "en"
    const val CHINESE = "zh"

    /** 未手动选择语言时跟随系统：中文环境显示中文，其余显示英文。 */
    private fun systemDefault(): String =
        if (Locale.getDefault().language.lowercase(Locale.ROOT).startsWith("zh")) CHINESE else ENGLISH

    fun current(context: Context): String =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LANGUAGE, null)
            ?: systemDefault()

    fun set(context: Context, language: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LANGUAGE, language)
            .apply()
    }

    fun wrap(context: Context): Context {
        val configuration = Configuration(context.resources.configuration)
        configuration.setLocale(Locale.forLanguageTag(current(context)))
        return context.createConfigurationContext(configuration)
    }
}

object AppStrings {

    private lateinit var appContext: Context
    private var localizedContext: Context? = null

    fun init(context: Context) {
        appContext = context.applicationContext
        localizedContext = AppLocale.wrap(appContext)
    }

    fun refreshLocale() {
        localizedContext = AppLocale.wrap(appContext)
    }

    fun get(id: Int, vararg args: Any): String {
        val context = localizedContext ?: appContext
        return if (args.isEmpty()) context.getString(id) else context.getString(id, *args)
    }

    fun getStringArray(id: Int): Array<String> =
        (localizedContext ?: appContext).resources.getStringArray(id)
}
