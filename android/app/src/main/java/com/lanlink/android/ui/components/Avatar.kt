package com.lanlink.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lanlink.android.ui.theme.QqBlue

@Composable
fun Avatar(
    text: String,
    modifier: Modifier = Modifier,
    size: Int = 48,
    backgroundColor: Color = QqBlue,
    contentColor: Color = Color.White
) {
    val initial = text.trim().take(1).ifBlank { "?" }
    Box(
        modifier = modifier
            .size(size.dp)
            .clip(CircleShape)
            .background(backgroundColor),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = initial, color = contentColor,
            fontSize = (size * 0.45).sp,
            textAlign = TextAlign.Center,
            maxLines = 1, overflow = TextOverflow.Clip,
            style = MaterialTheme.typography.titleMedium
        )
    }
}

@Composable
fun FileIconLarge() { /* 占位，后续可替换为 drawable */ }
