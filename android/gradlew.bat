@echo off
setlocal
cd /d "%~dp0"
java -Xmx2048m -Dorg.gradle.appname=gradlew -classpath "gradle\wrapper\gradle-wrapper.jar" org.gradle.wrapper.GradleWrapperMain %*
