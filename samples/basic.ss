<%-- Basic SilverStripe template demonstrating core syntax --%>
<!DOCTYPE html>
<html lang="en">
<head>
    <% require css("themes/default/css/main.css") %>
    <% require javascript("themes/default/javascript/app.js") %>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>$Title | $SiteConfig.Title</title>
</head>
<body class="$ClassName">

    <%-- Site header --%>
    <% include Includes/Header %>

    <main id="main-content">

        <%-- Page title and hero --%>
        <% if $HeroImage %>
            <section class="hero" style="background-image: url($HeroImage.URL)">
                <h1>$Title</h1>
                <% if $HeroSubtitle %>
                    <p class="hero-subtitle">$HeroSubtitle</p>
                <% end_if %>
            </section>
        <% else %>
            <header class="page-header">
                <h1>$Title</h1>
            </header>
        <% end_if %>

        <%-- Main content --%>
        <article class="content">
            $Content
        </article>

        <%-- Breadcrumbs --%>
        <% if $Breadcrumbs %>
            <nav aria-label="Breadcrumb">
                <ol class="breadcrumbs">
                    <% loop $Breadcrumbs %>
                        <li class="<% if $IsLast %>current<% end_if %>">
                            <% if $IsLast %>
                                <span>$Title.XML</span>
                            <% else %>
                                <a href="$Link">$Title.XML</a>
                            <% end_if %>
                        </li>
                    <% end_loop %>
                </ol>
            </nav>
        <% end_if %>

        <%-- Items listing with conditional empty state --%>
        <% if $Items %>
            <ul class="items-list">
                <% loop $Items %>
                    <li class="item $ClassName">
                        <h2><a href="$Link">$Title</a></h2>
                        <% if $Summary %>
                            <p class="summary">$Summary.LimitCharacters(200)</p>
                        <% end_if %>
                        <% if $Date %>
                            <time datetime="$Date.Format('Y-m-d')">
                                $Date.Format("d F Y")
                            </time>
                        <% end_if %>
                    </li>
                <% end_loop %>
            </ul>
        <% else %>
            <p class="empty-state">No items found.</p>
        <% end_if %>

        <%-- Pagination --%>
        <% include Pagination %>

    </main>

    <%-- Site footer --%>
    <% include Includes/Footer %>

</body>
</html>
