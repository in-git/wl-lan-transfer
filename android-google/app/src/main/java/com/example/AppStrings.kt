package com.example

import android.content.Context

object AppStrings {

    private lateinit var appContext: Context

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    fun get(id: Int, vararg args: Any): String =
        if (args.isEmpty()) appContext.getString(id) else appContext.getString(id, *args)

    fun getStringArray(id: Int): Array<String> = appContext.resources.getStringArray(id)
}
