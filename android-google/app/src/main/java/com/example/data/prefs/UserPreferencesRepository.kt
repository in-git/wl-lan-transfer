package com.example.data.prefs

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.security.SecureRandom

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "landrop_prefs")

data class UserProfile(
    val deviceCode: String,
    val nickname: String,
    val isOnboarded: Boolean,
    val avatarColorIndex: Int,
    val messageSoundEnabled: Boolean,
    val backgroundServiceEnabled: Boolean,
    val notificationsEnabled: Boolean,
)

class UserPreferencesRepository(private val context: Context) {

    private object Keys {
        val DEVICE_CODE = stringPreferencesKey("device_code")
        val NICKNAME = stringPreferencesKey("nickname")
        val IS_ONBOARDED = booleanPreferencesKey("is_onboarded")
        val AVATAR_COLOR_INDEX = intPreferencesKey("avatar_color_index")
        val MESSAGE_SOUND_ENABLED = booleanPreferencesKey("message_sound_enabled")
        val BACKGROUND_SERVICE_ENABLED = booleanPreferencesKey("background_service_enabled")
        val NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
    }

    val userProfileFlow: Flow<UserProfile> = context.dataStore.data.map { prefs ->
        UserProfile(
            deviceCode = prefs[Keys.DEVICE_CODE].orEmpty(),
            nickname = prefs[Keys.NICKNAME].orEmpty(),
            isOnboarded = prefs[Keys.IS_ONBOARDED] ?: false,
            avatarColorIndex = prefs[Keys.AVATAR_COLOR_INDEX] ?: 0,
            messageSoundEnabled = prefs[Keys.MESSAGE_SOUND_ENABLED] ?: true,
            backgroundServiceEnabled = prefs[Keys.BACKGROUND_SERVICE_ENABLED] ?: true,
            notificationsEnabled = prefs[Keys.NOTIFICATIONS_ENABLED] ?: true,
        )
    }

    suspend fun ensureDeviceCodeInitialized(): UserProfile {
        val current = userProfileFlow.first()
        if (current.deviceCode.length == 9) return current

        val random = SecureRandom()
        val generatedCode = (100_000_000 + random.nextInt(900_000_000)).toString()
        val colorIndex = random.nextInt(6)
        context.dataStore.edit { prefs ->
            if (prefs[Keys.DEVICE_CODE].isNullOrBlank()) {
                prefs[Keys.DEVICE_CODE] = generatedCode
            }
            if (prefs[Keys.AVATAR_COLOR_INDEX] == null) {
                prefs[Keys.AVATAR_COLOR_INDEX] = colorIndex
            }
        }
        return userProfileFlow.first()
    }

    suspend fun completeOnboarding(nickname: String) {
        val trimmed = nickname.trim()
        require(trimmed.isNotEmpty())
        ensureDeviceCodeInitialized()
        context.dataStore.edit { prefs ->
            prefs[Keys.NICKNAME] = trimmed
            prefs[Keys.IS_ONBOARDED] = true
        }
    }

    suspend fun updateNickname(nickname: String) {
        val trimmed = nickname.trim()
        if (trimmed.isEmpty()) return
        context.dataStore.edit { prefs ->
            prefs[Keys.NICKNAME] = trimmed
        }
    }

    suspend fun updateMessageSoundEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.MESSAGE_SOUND_ENABLED] = enabled
        }
    }

    suspend fun updateBackgroundServiceEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.BACKGROUND_SERVICE_ENABLED] = enabled
        }
    }

    suspend fun updateNotificationsEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.NOTIFICATIONS_ENABLED] = enabled
        }
    }
}
