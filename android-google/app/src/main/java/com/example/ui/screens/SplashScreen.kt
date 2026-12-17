package com.example.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.InfiniteTransition
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.AppStrings
import com.example.R
import com.example.ui.theme.OnboardingInk
import com.example.ui.theme.OnboardingMuted
import com.example.ui.theme.OnboardingMuted2
import com.example.ui.theme.SplashBackgroundBottom
import com.example.ui.theme.SplashBackgroundTop
import com.example.ui.theme.SplashGlow
import com.example.ui.theme.SplashLoaderFill
import com.example.ui.theme.SplashLoaderTrack
import com.example.ui.theme.SplashRingColor
import com.example.ui.theme.SplashTileBorder
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text

private data class RingPulse(val scale: Float, val alpha: Float)

@Composable
private fun rememberRingPulse(
    transition: InfiniteTransition,
    delayMillis: Int,
): RingPulse {
    val spec = infiniteRepeatable<Float>(
        animation = tween(durationMillis = 2800, easing = FastOutSlowInEasing),
        repeatMode = RepeatMode.Restart,
        initialStartOffset = StartOffset(delayMillis),
    )
    val scale by transition.animateFloat(
        initialValue = 0.82f,
        targetValue = 1.08f,
        animationSpec = spec,
        label = "ringScale$delayMillis",
    )
    val alpha by transition.animateFloat(
        initialValue = 0.75f,
        targetValue = 0f,
        animationSpec = spec,
        label = "ringAlpha$delayMillis",
    )
    return RingPulse(scale = scale, alpha = alpha)
}

@Composable
fun SplashScreen(
    preparing: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val bgTop = SplashBackgroundTop
    val bgBottom = SplashBackgroundBottom
    val glow = SplashGlow
    val ringColor = SplashRingColor
    val ink = OnboardingInk
    val muted = OnboardingMuted
    val muted2 = OnboardingMuted2
    val loaderTrack = SplashLoaderTrack
    val loaderFill = SplashLoaderFill
    val tileBorder = SplashTileBorder

    val tileProgress = remember { Animatable(0f) }
    val textProgress = remember { Animatable(0f) }
    val entranceEasing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    LaunchedEffect(Unit) {
        launch { tileProgress.animateTo(1f, tween(durationMillis = 280, easing = entranceEasing)) }
        delay(120)
        textProgress.animateTo(1f, tween(durationMillis = 280, easing = entranceEasing))
    }

    val ringTransition = rememberInfiniteTransition(label = "splash_rings")
    val ring1 = rememberRingPulse(ringTransition, 0)
    val ring2 = rememberRingPulse(ringTransition, 900)
    val ring3 = rememberRingPulse(ringTransition, 1800)
    val loadOffset by ringTransition.animateFloat(
        initialValue = -0.4f,
        targetValue = 1.05f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "splash_loader",
    )

    Box(
        modifier = modifier
            .fillMaxSize()
            .testTag("splash_screen")
            .drawBehind {
                drawRect(Brush.verticalGradient(listOf(bgTop, bgBottom)))
                drawRect(
                    Brush.radialGradient(
                        colors = listOf(glow, Color.Transparent),
                        center = Offset(size.width / 2f, size.height * 0.31f),
                        radius = size.width * 1.05f,
                    ),
                )
            },
    ) {
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .padding(top = 276.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .size(96.dp)
                    .drawBehind {
                        val center = Offset(size.width / 2f, size.height / 2f)
                        fun drawRing(diameterDp: Float, scale: Float, alpha: Float) {
                            drawCircle(
                                color = ringColor.copy(alpha = ringColor.alpha * alpha),
                                radius = diameterDp.dp.toPx() / 2f * scale,
                                center = center,
                                style = Stroke(width = 1.dp.toPx()),
                            )
                        }
                        drawRing(150f, ring1.scale, ring1.alpha)
                        drawRing(210f, ring2.scale, ring2.alpha)
                        drawRing(270f, ring3.scale, ring3.alpha)
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(96.dp)
                        .graphicsLayer {
                            val progress = tileProgress.value
                            scaleX = 0.92f + 0.08f * progress
                            scaleY = 0.92f + 0.08f * progress
                            alpha = progress
                        }
                        .shadow(
                            elevation = 18.dp,
                            shape = RoundedCornerShape(27.dp),
                            ambientColor = Color(0x470A84FF),
                            spotColor = Color(0x470A84FF),
                        )
                        .clip(RoundedCornerShape(27.dp))
                        .background(Color.White)
                        .border(1.dp, tileBorder, RoundedCornerShape(27.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.splash_icon),
                        contentDescription = AppStrings.get(R.string.app_name),
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                scaleX = 1.06f
                                scaleY = 1.06f
                            },
                        contentScale = ContentScale.Crop,
                    )
                }
            }

            Text(
                text = AppStrings.get(R.string.app_name),
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.5.sp,
                color = ink,
                modifier = Modifier
                    .padding(top = 28.dp)
                    .graphicsLayer {
                        translationY = (1f - textProgress.value) * 8.dp.toPx()
                        alpha = textProgress.value
                    },
            )
            Text(
                text = AppStrings.get(R.string.splash_tagline),
                fontSize = 15.5.sp,
                letterSpacing = 0.4.sp,
                color = muted,
                modifier = Modifier
                    .padding(top = 8.dp)
                    .graphicsLayer {
                        translationY = (1f - textProgress.value) * 8.dp.toPx()
                        alpha = textProgress.value
                    },
            )
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 44.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .width(72.dp)
                    .height(3.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(loaderTrack),
            ) {
                Box(
                    modifier = Modifier
                        .width(30.dp)
                        .fillMaxHeight()
                        .offset(x = (72.dp - 30.dp) * loadOffset)
                        .clip(RoundedCornerShape(2.dp))
                        .background(loaderFill),
                )
            }
            Spacer(Modifier.height(11.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = Icons.Outlined.VerifiedUser,
                    contentDescription = null,
                    tint = muted2,
                    modifier = Modifier.size(14.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text(
                    text = AppStrings.get(
                        if (preparing) R.string.splash_preparing else R.string.splash_trust_line,
                    ),
                    fontSize = 15.5.sp,
                    color = muted2,
                )
            }
        }
    }
}
