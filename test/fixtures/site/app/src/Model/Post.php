<?php
namespace App\Model;

class Post extends \SilverStripe\ORM\DataObject
{
    private static $db = ['Heading' => 'Text'];
    private static $has_one = ['Writer' => 'App\\Model\\Person'];
}
